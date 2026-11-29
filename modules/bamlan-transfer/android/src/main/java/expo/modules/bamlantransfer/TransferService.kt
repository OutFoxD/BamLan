package expo.modules.bamlantransfer

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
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

class TransferService : Service() {
  private var wakeLock: PowerManager.WakeLock? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val title = intent?.getStringExtra(EXTRA_TITLE) ?: "BamLan"
    val text = intent?.getStringExtra(EXTRA_TEXT) ?: ""
    val n = build(this, title, text, -1, true)
    try {
      if (Build.VERSION.SDK_INT >= 29) {
        startForeground(ONGOING_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
      } else {
        startForeground(ONGOING_ID, n)
      }
    } catch (e: Exception) {
      Log.w(TAG, "startForeground failed", e)
      stopSelf()
      return START_NOT_STICKY
    }
    if (wakeLock == null) {
      val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
      wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "bamlan:transfer").apply {
        setReferenceCounted(false)
        acquire(3 * 60 * 60 * 1000L)
      }
    }
    instance = this
    return START_NOT_STICKY
  }

  /** Android 15+: a dataSync service has a daily time limit. */
  override fun onTimeout(startId: Int, fgsType: Int) {
    finish()
  }

  override fun onDestroy() {
    releaseWakeLock()
    if (instance === this) instance = null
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
    if (instance === this) instance = null
    stopSelf()
  }

  private fun releaseWakeLock() {
    wakeLock?.let { if (it.isHeld) it.release() }
    wakeLock = null
  }

  companion object {
    private const val TAG = "BamlanTransfer"
    private const val CHANNEL = "bamlan-transfers"
    private const val ONGOING_ID = 4711
    private const val RESULT_ID = 4712
    private const val EXTRA_TITLE = "title"
    private const val EXTRA_TEXT = "text"

    @Volatile
    private var instance: TransferService? = null
    private val main = Handler(Looper.getMainLooper())

    fun start(ctx: Context, title: String, text: String): Boolean {
      val i = Intent(ctx, TransferService::class.java)
        .putExtra(EXTRA_TITLE, title)
        .putExtra(EXTRA_TEXT, text)
      return try {
        if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i) else ctx.startService(i)
        manager(ctx).cancel(RESULT_ID)
        true
      } catch (e: Exception) {
        Log.w(TAG, "could not start the transfer service", e)
        false
      }
    }

    fun update(ctx: Context, title: String, text: String, progress: Int) {
      if (instance == null) return
      manager(ctx).notify(ONGOING_ID, build(ctx, title, text, progress, true))
    }

    fun stop(ctx: Context, title: String?, text: String?) {
      val app = ctx.applicationContext
      main.post {
        instance?.finish()
        if (title != null) manager(app).notify(RESULT_ID, build(app, title, text ?: "", -1, false))
      }
    }

    private fun manager(ctx: Context) = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

    private fun build(ctx: Context, title: String, text: String, progress: Int, ongoing: Boolean): Notification {
      if (Build.VERSION.SDK_INT >= 26) {
        val nm = manager(ctx)
        if (nm.getNotificationChannel(CHANNEL) == null) {
          nm.createNotificationChannel(
            NotificationChannel(CHANNEL, "Copies to the printer", NotificationManager.IMPORTANCE_LOW).apply {
              description = "Progress of firmware copies to a printer's SD card"
              setShowBadge(false)
            },
          )
        }
      }
      val b = if (Build.VERSION.SDK_INT >= 26) {
        Notification.Builder(ctx, CHANNEL)
      } else {
        @Suppress("DEPRECATION")
        Notification.Builder(ctx)
      }
      b.setSmallIcon(if (ongoing) android.R.drawable.stat_sys_upload else android.R.drawable.stat_sys_upload_done)
        .setContentTitle(title)
        .setContentText(text)
        .setOngoing(ongoing)
        .setAutoCancel(!ongoing)
        .setOnlyAlertOnce(true)
        .setShowWhen(false)
      if (ongoing) {
        if (progress in 0..100) b.setProgress(100, progress, false) else b.setProgress(0, 0, true)
        if (Build.VERSION.SDK_INT >= 31) b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
      }
      ctx.packageManager.getLaunchIntentForPackage(ctx.packageName)?.let { launch ->
        launch.flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
        b.setContentIntent(
          PendingIntent.getActivity(ctx, 0, launch, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT),
        )
      }
      return b.build()
    }
  }
}
