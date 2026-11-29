package expo.modules.bamlanbackground

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build

/** Notification channels and builders for copies, watching prints, and print events. */
object Notifier {
  const val TRANSFERS = "bamlan-transfers"
  const val MONITOR = "bamlan-monitor"
  const val EVENTS = "bamlan-print-events"
  private const val EVENT_ID = 1

  fun manager(ctx: Context) = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

  fun enabled(ctx: Context): Boolean = manager(ctx).areNotificationsEnabled()

  private fun ensureChannels(ctx: Context) {
    if (Build.VERSION.SDK_INT < 26) return
    val nm = manager(ctx)
    fun add(id: String, name: String, about: String, importance: Int) {
      if (nm.getNotificationChannel(id) != null) return
      nm.createNotificationChannel(
        NotificationChannel(id, name, importance).apply {
          description = about
          setShowBadge(importance >= NotificationManager.IMPORTANCE_DEFAULT)
        },
      )
    }
    add(EVENTS, "Print updates", "A print finished, failed, paused or needs attention", NotificationManager.IMPORTANCE_HIGH)
    add(MONITOR, "Watching prints", "Shown while BamLan keeps an eye on a print in the background", NotificationManager.IMPORTANCE_LOW)
    add(TRANSFERS, "Copies to the printer", "Progress of firmware copies to a printer's SD card", NotificationManager.IMPORTANCE_LOW)
  }

  private fun builder(ctx: Context, channel: String): Notification.Builder {
    ensureChannels(ctx)
    return if (Build.VERSION.SDK_INT >= 26) {
      Notification.Builder(ctx, channel)
    } else {
      @Suppress("DEPRECATION")
      Notification.Builder(ctx)
    }
  }

  /** Opens `url` (a bamlan:// link) in the app, or just the app. */
  private fun open(ctx: Context, url: String?, requestCode: Int): PendingIntent? {
    val intent = if (url != null) {
      Intent(Intent.ACTION_VIEW, Uri.parse(url)).setPackage(ctx.packageName)
    } else {
      ctx.packageManager.getLaunchIntentForPackage(ctx.packageName) ?: return null
    }
    intent.flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
    return PendingIntent.getActivity(
      ctx,
      requestCode,
      intent,
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )
  }

  fun ongoing(ctx: Context, kind: Kind, title: String, text: String, progress: Int, url: String?): Notification {
    val b = builder(ctx, kind.channel)
      .setSmallIcon(kind.icon)
      .setContentTitle(title)
      .setContentText(text)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setShowWhen(false)
      .setCategory(if (kind == Kind.MONITOR) Notification.CATEGORY_SERVICE else Notification.CATEGORY_PROGRESS)
    if (progress in 0..100) b.setProgress(100, progress, false) else if (progress == -1) b.setProgress(0, 0, true)
    if (Build.VERSION.SDK_INT >= 31) b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
    open(ctx, url, kind.notificationId)?.let { b.setContentIntent(it) }
    return b.build()
  }

  /**
   * A dismissable notification. `channel` is "events" (print updates, may carry a photo)
   * or "transfers" (how a copy ended). The same `tag` replaces an earlier one.
   */
  fun post(ctx: Context, channel: String, tag: String, title: String, text: String, imagePath: String?, url: String?, error: Boolean) {
    val events = channel == "events"
    val b = builder(ctx, if (events) EVENTS else TRANSFERS)
      .setSmallIcon(if (events) R.drawable.bamlan_notify else android.R.drawable.stat_sys_upload_done)
      .setContentTitle(title)
      .setContentText(text)
      .setAutoCancel(true)
      .setShowWhen(true)
      .setWhen(System.currentTimeMillis())
      .setCategory(if (error) Notification.CATEGORY_ERROR else Notification.CATEGORY_STATUS)
    val picture = imagePath?.let { loadPicture(it) }
    if (picture != null) {
      val style = Notification.BigPictureStyle().bigPicture(picture).setSummaryText(text)
      if (Build.VERSION.SDK_INT >= 31) style.showBigPictureWhenCollapsed(true)
      b.setStyle(style)
    } else {
      b.setStyle(Notification.BigTextStyle().bigText(text))
    }
    open(ctx, url, tag.hashCode())?.let { b.setContentIntent(it) }
    manager(ctx).notify(tag, EVENT_ID, b.build())
  }

  fun cancel(ctx: Context, tag: String) {
    manager(ctx).cancel(tag, EVENT_ID)
  }

  private fun loadPicture(path: String): Bitmap? {
    val file = path.removePrefix("file://")
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(file, bounds)
    if (bounds.outWidth <= 0) return null
    var sample = 1
    while (bounds.outWidth / sample > 1280) sample *= 2
    return BitmapFactory.decodeFile(file, BitmapFactory.Options().apply { inSampleSize = sample })
  }
}
