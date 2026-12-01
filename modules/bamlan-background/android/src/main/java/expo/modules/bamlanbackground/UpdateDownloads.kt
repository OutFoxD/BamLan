package expo.modules.bamlanbackground

import android.app.DownloadManager
import android.content.Context
import android.net.Uri
import java.io.File

/**
 * Downloads an app update with Android's DownloadManager: it runs in a system process, so
 * it keeps going when BamLan is in the background or closed, retries on its own after a
 * network change, and shows its progress in a notification. The APK goes to BamLan's own
 * external files folder (update/), which needs no storage permission.
 */
object UpdateDownloads {
  private const val DIR = "update"

  private fun manager(context: Context) = context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager

  /** Starts a download; returns its id. */
  fun start(context: Context, url: String, fileName: String, title: String): Long {
    val dir = context.getExternalFilesDir(DIR) ?: throw IllegalStateException("No storage for the download")
    File(dir, fileName).delete()
    val request = DownloadManager.Request(Uri.parse(url))
      .setTitle(title)
      .setDescription("App update")
      .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE)
      .setDestinationInExternalFilesDir(context, DIR, fileName)
      .setAllowedOverMetered(true)
      .setAllowedOverRoaming(true)
    return manager(context).enqueue(request)
  }

  /**
   * status: "pending", "running", "paused" (waiting for the network or a retry), "done",
   * "failed" or "missing" (cancelled from the notification, or unknown); bytes and total
   * (-1 while unknown); reason (DownloadManager's code when paused or failed); path.
   */
  fun status(context: Context, id: Long): Map<String, Any?> {
    val cursor = manager(context).query(DownloadManager.Query().setFilterById(id))
      ?: return mapOf("status" to "missing")
    cursor.use { c ->
      if (!c.moveToFirst()) return mapOf("status" to "missing")
      val status = when (c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS))) {
        DownloadManager.STATUS_SUCCESSFUL -> "done"
        DownloadManager.STATUS_FAILED -> "failed"
        DownloadManager.STATUS_PAUSED -> "paused"
        DownloadManager.STATUS_PENDING -> "pending"
        else -> "running"
      }
      return mapOf(
        "status" to status,
        "bytes" to c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR)).toDouble(),
        "total" to c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES)).toDouble(),
        "reason" to c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON)),
        "path" to c.getString(c.getColumnIndexOrThrow(DownloadManager.COLUMN_LOCAL_URI)),
      )
    }
  }

  /** Stops a download and removes its file. */
  fun cancel(context: Context, id: Long) {
    manager(context).remove(id)
  }

  /** Removes every downloaded update. */
  fun clear(context: Context) {
    context.getExternalFilesDir(DIR)?.listFiles()?.forEach { it.delete() }
  }
}
