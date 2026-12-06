package expo.modules.bamlanbackground

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.Base64
import android.view.View
import com.facebook.react.bridge.ReactContext
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Background work for BamLan on Android: foreground services (a firmware copy, watching a
 * print), print notifications, and a camera still for them.
 */
class BamlanBackgroundModule : Module() {
  private var pendingIntent: Intent? = null

  /** Services this module holds the JS keep-alive for. */
  private val holding = mutableSetOf<Kind>()

  override fun definition() = ModuleDefinition {
    Name("BamlanBackground")

    Events("onWebDownload", "onIncomingFile")

    // A file opened with BamLan or shared to it while the app is running.
    OnNewIntent { intent ->
      if (IncomingFiles.uriOf(intent) != null) {
        pendingIntent = intent
        sendEvent("onIncomingFile", mapOf<String, Any?>())
      }
    }

    /**
     * The file another app opened with or shared to BamLan (the launch intent, or the last
     * one while running), copied into cache/incoming; null if there's none or it was taken.
     */
    AsyncFunction("takeIncomingFile") {
      val ctx = appContext.reactContext ?: return@AsyncFunction null
      val intent: Intent = pendingIntent ?: appContext.currentActivity?.intent ?: return@AsyncFunction null
      pendingIntent = null
      IncomingFiles.take(ctx, intent)
    }

    /** The name a content:// file has in its app ("lemon_press.stl"), if it says. */
    AsyncFunction("contentName") { uri: String ->
      val ctx = appContext.reactContext ?: return@AsyncFunction null
      IncomingFiles.displayName(ctx, Uri.parse(uri))
    }

    /**
     * The WebView behind viewTag (the target of its events) reports its downloads as
     * onWebDownload events instead of saving them to Downloads; frameScript, if given, runs
     * at document start in every frame. See WebDownloads.kt.
     */
    AsyncFunction("attachWebView") { viewTag: Int, frameScript: String? ->
      val root = appContext.findView<View>(viewTag)
      return@AsyncFunction WebDownloads.attach(root, frameScript) { sendEvent("onWebDownload", it) }
    }.runOnQueue(Queues.MAIN)

    /** kind: "transfer" or "monitor". False if Android refused (the app wasn't in the foreground). */
    Function("startService") { kind: String, title: String, text: String, url: String? ->
      val k = kindOf(kind)
      val ok = OngoingService.start(context, k, title, text, url)
      if (ok) hold(k)
      return@Function ok
    }

    /** progress: 0..100, -1 for "working on it", -2 for no bar. */
    Function("updateService") { kind: String, title: String, text: String, progress: Int, url: String? ->
      OngoingService.update(context, kindOf(kind), title, text, progress, url)
    }

    Function("stopService") { kind: String ->
      val k = kindOf(kind)
      OngoingService.stop(k)
      release(k)
    }

    Function("isServiceRunning") { kind: String ->
      return@Function OngoingService.isRunning(kindOf(kind))
    }

    /** channel: "events" or "transfers". */
    Function("post") { channel: String, tag: String, title: String, text: String, imagePath: String?, url: String?, error: Boolean ->
      Notifier.post(context, channel, tag, title, text, imagePath, url, error)
    }

    Function("cancel") { tag: String ->
      Notifier.cancel(context, tag)
    }

    Function("notificationsEnabled") {
      return@Function Notifier.enabled(context)
    }

    /** Average colour around (x, y), both 0..1 of the picture: "#RRGGBB", or null. */
    AsyncFunction("sampleColor") { path: String, x: Double, y: Double, radius: Double ->
      return@AsyncFunction ColorSampler.sample(path, x, y, radius)
    }

    /** The picture's main colours, likeliest filament first. */
    AsyncFunction("dominantColors") { path: String, count: Int ->
      return@AsyncFunction ColorSampler.dominant(path, count)
    }

    /** One H.264 keyframe (Annex-B, base64) to a JPEG file. */
    AsyncFunction("keyframeToJpeg") { base64: String, outPath: String ->
      return@AsyncFunction H264Snapshot.decode(Base64.decode(base64, Base64.DEFAULT), outPath)
    }

    // App updates (GitHub builds only; see Updater.kt).

    Function("canInstallPackages") {
      return@Function Updater.canInstall(context)
    }

    Function("openInstallSettings") {
      Updater.openSettings(context)
    }

    /** Resolves "installed", "cancelled" or "failed: <reason>". */
    AsyncFunction("installApk") { path: String, sha256: String?, promise: Promise ->
      Updater.activity = { appContext.currentActivity }
      Updater.install(context, path, sha256) { result -> promise.resolve(result) }
    }

    /** Starts a DownloadManager download of an update; returns its id. */
    Function("startUpdateDownload") { url: String, fileName: String, title: String ->
      return@Function UpdateDownloads.start(context, url, fileName, title).toDouble()
    }

    Function("updateDownloadStatus") { id: Double ->
      return@Function UpdateDownloads.status(context, id.toLong())
    }

    Function("cancelUpdateDownload") { id: Double ->
      UpdateDownloads.cancel(context, id.toLong())
    }

    Function("clearUpdateFiles") {
      UpdateDownloads.clear(context)
    }

    /** Shows Android's install screen if it came while the app had no activity. */
    Function("continueInstall") {
      return@Function Updater.showPendingConfirm()
    }
  }

  private fun kindOf(kind: String) = if (kind == "transfer") Kind.TRANSFER else Kind.MONITOR

  private fun hold(k: Kind) {
    val rc = appContext.reactContext as? ReactContext ?: return
    synchronized(holding) {
      if (!holding.add(k)) return
    }
    KeepAlive.acquire(rc)
  }

  private fun release(k: Kind) {
    val rc = appContext.reactContext as? ReactContext ?: return
    synchronized(holding) {
      if (!holding.remove(k)) return
    }
    KeepAlive.release(rc)
  }

  private val context: Context
    get() = requireNotNull(appContext.reactContext) { "No React context" }
}
