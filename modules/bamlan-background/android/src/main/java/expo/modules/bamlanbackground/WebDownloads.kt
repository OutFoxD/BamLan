package expo.modules.bamlanbackground

import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.URLUtil
import android.webkit.WebView
import androidx.webkit.ScriptHandler
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import java.util.WeakHashMap

/**
 * Takes over a WebView's downloads (the Printables browser). react-native-webview's own handler
 * hands https downloads to DownloadManager, into the phone's public Downloads where BamLan
 * never sees them, and drops blob: and data: downloads without a word. Here each download
 * goes to JS instead, which saves it into BamLan's models.
 *
 * It can also run a script at document start in every frame (the page script that reads
 * files the page builds), where react-native-webview only reaches the main frame on Android.
 */
object WebDownloads {
  private val scripts = WeakHashMap<WebView, ScriptHandler>()

  private fun find(v: View?): WebView? {
    if (v == null) return null
    if (v is WebView) return v
    if (v is ViewGroup) for (i in 0 until v.childCount) find(v.getChildAt(i))?.let { return it }
    return null
  }

  /** Must run on the UI thread. Returns what it did, for the debug log. */
  fun attach(root: View?, frameScript: String?, onDownload: (Map<String, Any?>) -> Unit): String {
    val web = find(root) ?: return "no WebView found"
    web.setDownloadListener { url, userAgent, contentDisposition, mimetype, contentLength ->
      val cookie = try {
        if (url.startsWith("http")) CookieManager.getInstance().getCookie(url) else null
      } catch (e: Exception) {
        null
      }
      val name = try {
        URLUtil.guessFileName(url, contentDisposition, mimetype)
      } catch (e: Exception) {
        "download"
      }
      onDownload(
        mapOf(
          "url" to url,
          "name" to name,
          "contentDisposition" to (contentDisposition ?: ""),
          "mimetype" to (mimetype ?: ""),
          "length" to contentLength.toDouble(),
          "userAgent" to (userAgent ?: ""),
          "cookie" to cookie,
        )
      )
    }
    if (frameScript == null) return "downloads attached"
    if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
      return "downloads attached; this WebView can't run scripts in frames"
    }
    scripts.remove(web)?.remove()
    scripts[web] = WebViewCompat.addDocumentStartJavaScript(web, frameScript, setOf("*"))
    return "downloads attached, page script in every frame"
  }
}
