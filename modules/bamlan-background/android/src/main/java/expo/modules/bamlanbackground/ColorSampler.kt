package expo.modules.bamlanbackground

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

/** Colours from a camera picture, for setting a spool's colour from what the camera sees. */
object ColorSampler {
  private fun load(path: String, maxWidth: Int): Bitmap? {
    val file = path.removePrefix("file://")
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(file, bounds)
    if (bounds.outWidth <= 0) return null
    var sample = 1
    while (bounds.outWidth / (sample * 2) >= maxWidth) sample *= 2
    return BitmapFactory.decodeFile(file, BitmapFactory.Options().apply { inSampleSize = sample })
  }

  private fun hex(r: Int, g: Int, b: Int) = String.format("#%02X%02X%02X", r, g, b)

  /** The average colour in a small circle around (x, y), both 0..1 of the picture. */
  fun sample(path: String, x: Double, y: Double, radius: Double): String? {
    val bmp = load(path, 640) ?: return null
    return try {
      val cx = (x * bmp.width).toInt()
      val cy = (y * bmp.height).toInt()
      val r = max(1, (radius * bmp.width).toInt())
      var sr = 0L
      var sg = 0L
      var sb = 0L
      var n = 0L
      for (py in max(0, cy - r)..min(bmp.height - 1, cy + r)) {
        for (px in max(0, cx - r)..min(bmp.width - 1, cx + r)) {
          if ((px - cx) * (px - cx) + (py - cy) * (py - cy) > r * r) continue
          val c = bmp.getPixel(px, py)
          sr += Color.red(c)
          sg += Color.green(c)
          sb += Color.blue(c)
          n++
        }
      }
      if (n == 0L) null else hex((sr / n).toInt(), (sg / n).toInt(), (sb / n).toInt())
    } finally {
      bmp.recycle()
    }
  }

  /**
   * The main colours of the picture, most likely filament first: pixels grouped by colour,
   * the groups ranked by size with a boost for saturated ones (a coloured print stands out
   * from the grey chamber), and near-duplicates dropped.
   */
  fun dominant(path: String, count: Int): List<String> {
    val bmp = load(path, 160) ?: return emptyList()
    return try {
      // 4 bits per channel: 4096 groups, each keeps the sum of its real colours.
      val n = IntArray(4096)
      val rs = LongArray(4096)
      val gs = LongArray(4096)
      val bs = LongArray(4096)
      val pixels = IntArray(bmp.width * bmp.height)
      bmp.getPixels(pixels, 0, bmp.width, 0, 0, bmp.width, bmp.height)
      for (c in pixels) {
        val r = Color.red(c)
        val g = Color.green(c)
        val b = Color.blue(c)
        val k = ((r shr 4) shl 8) or ((g shr 4) shl 4) or (b shr 4)
        n[k]++
        rs[k] += r.toLong()
        gs[k] += g.toLong()
        bs[k] += b.toLong()
      }
      data class Group(val r: Int, val g: Int, val b: Int, val score: Double)
      val groups = ArrayList<Group>()
      for (k in 0 until 4096) {
        if (n[k] == 0) continue
        val r = (rs[k] / n[k]).toInt()
        val g = (gs[k] / n[k]).toInt()
        val b = (bs[k] / n[k]).toInt()
        val hi = max(r, max(g, b))
        val lo = min(r, min(g, b))
        val sat = if (hi == 0) 0.0 else (hi - lo).toDouble() / hi
        // Very dark pixels are mostly shadow and the chamber walls.
        val dark = if (hi < 40) 0.3 else 1.0
        groups.add(Group(r, g, b, n[k] * (1 + 2 * sat) * dark))
      }
      groups.sortByDescending { it.score }
      val picked = ArrayList<Group>()
      for (g in groups) {
        if (picked.size >= count) break
        val far = picked.all { p ->
          val dr = (p.r - g.r).toDouble()
          val dg = (p.g - g.g).toDouble()
          val db = (p.b - g.b).toDouble()
          sqrt(dr * dr + dg * dg + db * db) > 48
        }
        if (far) picked.add(g)
      }
      picked.map { hex(it.r, it.g, it.b) }
    } finally {
      bmp.recycle()
    }
  }
}
