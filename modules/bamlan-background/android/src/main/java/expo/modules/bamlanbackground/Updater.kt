package expo.modules.bamlanbackground

import android.annotation.SuppressLint
import android.app.Activity
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageInstaller
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import java.io.File
import java.security.MessageDigest

/**
 * Installs an update of BamLan itself from a downloaded APK (only in builds from GitHub;
 * the Play Store build has no install permission and never calls this).
 *
 * Uses a PackageInstaller session. Android shows its own "Update this app?" screen
 * (STATUS_PENDING_USER_ACTION), which BamLan starts; confirming it closes BamLan and
 * installs the update. The result comes back as a broadcast to [receiver].
 */
object Updater {
  private const val ACTION = "expo.modules.bamlanbackground.INSTALL_STATUS"

  private var receiver: BroadcastReceiver? = null
  private val waiting = mutableMapOf<Int, (String) -> Unit>()
  private val main = Handler(Looper.getMainLooper())

  /** Android's confirm screen, when it couldn't be shown yet (no activity). */
  @Volatile private var pendingConfirm: Intent? = null

  /** The app's activity, if it has one right now. */
  @Volatile var activity: () -> Activity? = { null }

  /** Whether BamLan may install apps ("Install unknown apps" in Android's settings). */
  fun canInstall(context: Context): Boolean =
    Build.VERSION.SDK_INT < 26 || context.packageManager.canRequestPackageInstalls()

  /** Opens BamLan's "Install unknown apps" page in Android's settings. */
  fun openSettings(context: Context) {
    val intent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}"))
    start(context, intent)
  }

  /**
   * Installs the APK at [path] (a file:// URI or a path). [done] gets "installed",
   * "cancelled" or "failed: <reason>". After a successful update Android ends this
   * process, so "installed" is rarely seen.
   */
  fun install(context: Context, path: String, sha256: String?, done: (String) -> Unit) {
    val app = context.applicationContext
    val file = File(Uri.parse(path).path ?: path)
    if (!file.isFile || file.length() == 0L) return done("failed: The downloaded update is missing.")
    if (!sha256.isNullOrEmpty() && !sha256.equals(digest(file), ignoreCase = true)) {
      file.delete()
      return done("failed: The downloaded update is damaged. Try again.")
    }
    register(app)
    val installer = app.packageManager.packageInstaller
    val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
    params.setAppPackageName(app.packageName)
    params.setSize(file.length())
    // Always let Android ask: a silent update would close BamLan out of nowhere.
    if (Build.VERSION.SDK_INT >= 31) {
      params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_REQUIRED)
    }
    val id = try {
      installer.createSession(params)
    } catch (e: Exception) {
      return done("failed: ${e.message ?: e.javaClass.simpleName}")
    }
    synchronized(waiting) { waiting[id] = done }
    try {
      installer.openSession(id).use { session ->
        file.inputStream().use { input ->
          session.openWrite("base.apk", 0, file.length()).use { out ->
            input.copyTo(out, 1 shl 16)
            session.fsync(out)
          }
        }
        val status = Intent(ACTION).setPackage(app.packageName)
        var flags = PendingIntent.FLAG_UPDATE_CURRENT
        // The installer fills in the result, so the intent must be mutable.
        if (Build.VERSION.SDK_INT >= 31) flags = flags or PendingIntent.FLAG_MUTABLE
        session.commit(PendingIntent.getBroadcast(app, id, status, flags).intentSender)
      }
    } catch (e: Exception) {
      synchronized(waiting) { waiting.remove(id) }
      try {
        installer.abandonSession(id)
      } catch (ignored: Exception) {
        // already gone
      }
      done("failed: ${e.message ?: e.javaClass.simpleName}")
    }
  }

  /** Shows Android's confirm screen if it's still waiting for an activity. */
  fun showPendingConfirm(): Boolean {
    val confirm = pendingConfirm ?: return false
    val act = activity() ?: return false
    pendingConfirm = null
    start(act, confirm)
    return true
  }

  @SuppressLint("UnspecifiedRegisterReceiverFlag")
  private fun register(app: Context) {
    synchronized(this) {
      if (receiver != null) return
      val r = object : BroadcastReceiver() {
        override fun onReceive(c: Context, intent: Intent) = onStatus(c, intent)
      }
      if (Build.VERSION.SDK_INT >= 33) app.registerReceiver(r, IntentFilter(ACTION), Context.RECEIVER_NOT_EXPORTED)
      else app.registerReceiver(r, IntentFilter(ACTION))
      receiver = r
    }
  }

  private fun onStatus(context: Context, intent: Intent) {
    val id = intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1)
    when (val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
      PackageInstaller.STATUS_PENDING_USER_ACTION -> {
        val confirm = confirmIntent(intent) ?: return finish(id, "failed: Android didn't show its install screen.")
        val act = activity()
        if (act != null) start(act, confirm) else pendingConfirm = confirm
      }
      PackageInstaller.STATUS_SUCCESS -> finish(id, "installed")
      PackageInstaller.STATUS_FAILURE_ABORTED -> finish(id, "cancelled")
      else -> {
        val message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)
        finish(id, "failed: ${reason(status, message)}")
      }
    }
  }

  private fun finish(id: Int, result: String) {
    pendingConfirm = null
    val done = synchronized(waiting) { waiting.remove(id) } ?: return
    done(result)
  }

  @Suppress("DEPRECATION")
  private fun confirmIntent(intent: Intent): Intent? =
    if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
    else intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)

  private fun reason(status: Int, message: String?): String = when (status) {
    PackageInstaller.STATUS_FAILURE_CONFLICT ->
      "It conflicts with the BamLan that's installed (signed with another key?). Install it from GitHub by hand."
    PackageInstaller.STATUS_FAILURE_INCOMPATIBLE -> "This phone can't run that version."
    PackageInstaller.STATUS_FAILURE_INVALID -> "The downloaded update isn't a valid app."
    PackageInstaller.STATUS_FAILURE_STORAGE -> "Not enough free storage on the phone."
    PackageInstaller.STATUS_FAILURE_BLOCKED -> "Android blocked the install."
    else -> message ?: "Android couldn't install it (status $status)."
  }

  private fun start(context: Context, intent: Intent) {
    main.post {
      try {
        if (context is Activity) context.startActivity(intent)
        else context.startActivity(Intent(intent).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      } catch (ignored: Exception) {
        // nothing to open it with
      }
    }
  }

  private fun digest(file: File): String {
    val md = MessageDigest.getInstance("SHA-256")
    file.inputStream().use { input ->
      val buf = ByteArray(1 shl 16)
      while (true) {
        val n = input.read(buf)
        if (n < 0) break
        md.update(buf, 0, n)
      }
    }
    return md.digest().joinToString("") { "%02x".format(it) }
  }
}
