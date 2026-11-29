package expo.modules.bamlanbackground

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.util.Log
import java.util.concurrent.ConcurrentHashMap

enum class Kind(val notificationId: Int, val channel: String, val fgsType: Int, val icon: Int, val wakeMs: Long) {
  /** A firmware copy to a printer. */
  TRANSFER(4711, Notifier.TRANSFERS, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC, android.R.drawable.stat_sys_upload, 3 * 60 * 60 * 1000L),

  /** Staying connected to printers with a running print, for notifications. */
  MONITOR(4713, Notifier.MONITOR, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE, R.drawable.bamlan_notify, 24 * 60 * 60 * 1000L),
}

/**
 * Foreground services keep BamLan's process running, with network access, while it's in the
 * background: Android otherwise freezes it and cuts its connections within seconds.
 */
abstract class OngoingService : Service() {
  protected abstract val kind: Kind
  private var wakeLock: PowerManager.WakeLock? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val n = Notifier.ongoing(
      this,
      kind,
      intent?.getStringExtra(EXTRA_TITLE) ?: "BamLan",
      intent?.getStringExtra(EXTRA_TEXT) ?: "",
      -1,
      intent?.getStringExtra(EXTRA_URL),
    )
    try {
      if (Build.VERSION.SDK_INT >= 29) startForeground(kind.notificationId, n, kind.fgsType) else startForeground(kind.notificationId, n)
    } catch (e: Exception) {
      Log.w(TAG, "startForeground failed for $kind", e)
      stopSelf()
      return START_NOT_STICKY
    }
    if (wakeLock == null) {
      val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
      wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "bamlan:${kind.name.lowercase()}").apply {
        setReferenceCounted(false)
        acquire(kind.wakeMs)
      }
    }
    running[kind] = this
    // Stopped while it was still starting: Android insists on startForeground first.
    if (wanted[kind] != true) finish()
    return START_NOT_STICKY
  }

  /** Android 15+: time limits for some service types. */
  override fun onTimeout(startId: Int, fgsType: Int) {
    finish()
  }

  override fun onDestroy() {
    releaseWakeLock()
    running.remove(kind, this)
    super.onDestroy()
  }

  fun finish() {
    releaseWakeLock()
    if (Build.VERSION.SDK_INT >= 24) {
      stopForeground(STOP_FOREGROUND_REMOVE)
    } else {
      @Suppress("DEPRECATION")
      stopForeground(true)
    }
    running.remove(kind, this)
    stopSelf()
  }

  private fun releaseWakeLock() {
    wakeLock?.let { if (it.isHeld) it.release() }
    wakeLock = null
  }

  companion object {
    private const val TAG = "BamlanBackground"
    private const val EXTRA_TITLE = "title"
    private const val EXTRA_TEXT = "text"
    private const val EXTRA_URL = "url"
    private val running = ConcurrentHashMap<Kind, OngoingService>()
    private val wanted = ConcurrentHashMap<Kind, Boolean>()
    private val main = Handler(Looper.getMainLooper())

    private fun classOf(kind: Kind): Class<out OngoingService> =
      if (kind == Kind.TRANSFER) TransferService::class.java else MonitorService::class.java

    fun start(ctx: Context, kind: Kind, title: String, text: String, url: String?): Boolean {
      wanted[kind] = true
      val i = Intent(ctx, classOf(kind)).putExtra(EXTRA_TITLE, title).putExtra(EXTRA_TEXT, text).putExtra(EXTRA_URL, url)
      return try {
        if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i) else ctx.startService(i)
        true
      } catch (e: Exception) {
        // Android 12+ refuses when the app isn't in the foreground.
        Log.w(TAG, "could not start $kind", e)
        wanted[kind] = false
        false
      }
    }

    fun isRunning(kind: Kind) = running.containsKey(kind)

    fun update(ctx: Context, kind: Kind, title: String, text: String, progress: Int, url: String?) {
      if (!running.containsKey(kind)) return
      Notifier.manager(ctx).notify(kind.notificationId, Notifier.ongoing(ctx, kind, title, text, progress, url))
    }

    fun stop(kind: Kind) {
      wanted[kind] = false
      main.post { running[kind]?.finish() }
    }
  }
}

class TransferService : OngoingService() {
  override val kind = Kind.TRANSFER
}

class MonitorService : OngoingService() {
  override val kind = Kind.MONITOR
}
