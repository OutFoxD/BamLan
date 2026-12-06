package expo.modules.bamlanbackground

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import java.io.File

/**
 * Files other apps hand to BamLan: "Open with" from a file manager (ACTION_VIEW, see the
 * intent filters in app.config.js) or Share (ACTION_SEND). The file is copied into
 * cache/incoming under its real name, because the permission to read a content:// link
 * ends with the activity, and content links rarely end in the file's name.
 */
object IncomingFiles {
  private const val TAKEN = "bamlan.incoming.taken"

  fun uriOf(intent: Intent?): Uri? {
    if (intent == null || intent.getBooleanExtra(TAKEN, false)) return null
    val uri: Uri? = when (intent.action) {
      Intent.ACTION_VIEW -> intent.data
      Intent.ACTION_SEND -> stream(intent)
      Intent.ACTION_SEND_MULTIPLE -> streams(intent)?.firstOrNull()
      else -> null
    }
    return uri?.takeIf { it.scheme == "content" || it.scheme == "file" }
  }

  @Suppress("DEPRECATION")
  private fun stream(intent: Intent): Uri? =
    if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
    else intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)

  @Suppress("DEPRECATION")
  private fun streams(intent: Intent): List<Uri>? =
    if (Build.VERSION.SDK_INT >= 33) intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
    else intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)

  /** The name the providing app shows for this file ("lemon_press.stl"), if it says. */
  fun displayName(context: Context, uri: Uri): String? {
    if (uri.scheme == "file") return uri.lastPathSegment
    return try {
      context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
        if (c.moveToFirst() && !c.isNull(0)) c.getString(0) else null
      }
    } catch (e: Exception) {
      null
    }
  }

  /** Copies the intent's file into cache/incoming and marks the intent as handled. */
  fun take(context: Context, intent: Intent): Map<String, Any?>? {
    val uri = uriOf(intent) ?: return null
    intent.putExtra(TAKEN, true)
    val name = (displayName(context, uri) ?: uri.lastPathSegment ?: "model")
      .replace(Regex("[\\\\/:*?\"<>|\\x00-\\x1f]+"), "_")
      .takeLast(120)
      .ifBlank { "model" }
    val dir = File(context.cacheDir, "incoming")
    dir.deleteRecursively()
    dir.mkdirs()
    val out = File(dir, name)
    val input = context.contentResolver.openInputStream(uri) ?: throw IllegalStateException("The file couldn't be opened.")
    val size = input.use { i -> out.outputStream().use { o -> i.copyTo(o) } }
    return mapOf(
      "uri" to Uri.fromFile(out).toString(),
      "name" to name,
      "size" to size.toDouble(),
      "mime" to (intent.type ?: context.contentResolver.getType(uri) ?: ""),
    )
  }
}
