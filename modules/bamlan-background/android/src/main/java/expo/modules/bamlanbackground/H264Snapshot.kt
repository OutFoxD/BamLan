package expo.modules.bamlanbackground

import android.graphics.ImageFormat
import android.graphics.Rect
import android.graphics.YuvImage
import android.media.Image
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.os.SystemClock
import android.util.Log
import java.io.FileOutputStream
import java.nio.ByteBuffer

/**
 * Decodes one H.264 keyframe (Annex-B: SPS, PPS and the IDR slices, as the X1/H2 camera
 * sends them) into a JPEG file, for the photo in a "print finished" notification.
 */
object H264Snapshot {
  private const val TAG = "BamlanBackground"
  private val START = byteArrayOf(0, 0, 0, 1)

  fun decode(annexB: ByteArray, outPath: String, timeoutMs: Long = 5000): Boolean {
    val units = split(annexB)
    val sps = units.firstOrNull { type(it) == 7 } ?: return false
    val pps = units.firstOrNull { type(it) == 8 } ?: return false
    val slices = units.filter { type(it) == 5 || type(it) == 1 }
    if (slices.isEmpty()) return false
    val frame = slices.fold(ByteArray(0)) { acc, nal -> acc + START + nal }

    val format = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, 1920, 1080).apply {
      setByteBuffer("csd-0", ByteBuffer.wrap(START + sps))
      setByteBuffer("csd-1", ByteBuffer.wrap(START + pps))
      setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Flexible)
      setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, frame.size + 4096)
    }
    val codec = try {
      MediaCodec.createDecoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
    } catch (e: Exception) {
      Log.w(TAG, "no H.264 decoder", e)
      return false
    }
    try {
      codec.configure(format, null, null, 0)
      codec.start()
      val info = MediaCodec.BufferInfo()
      var fed = false
      var ended = false
      val deadline = SystemClock.uptimeMillis() + timeoutMs
      while (SystemClock.uptimeMillis() < deadline) {
        if (!ended) {
          val i = codec.dequeueInputBuffer(10_000)
          if (i >= 0) {
            if (!fed) {
              val buf = codec.getInputBuffer(i) ?: return false
              buf.clear()
              buf.put(frame)
              codec.queueInputBuffer(i, 0, frame.size, 0, 0)
              fed = true
            } else {
              codec.queueInputBuffer(i, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
              ended = true
            }
          }
        }
        val o = codec.dequeueOutputBuffer(info, 10_000)
        if (o >= 0) {
          if (info.size > 0) {
            val image = codec.getOutputImage(o)
            if (image != null) {
              val ok = try {
                writeJpeg(image, outPath)
              } finally {
                image.close()
              }
              codec.releaseOutputBuffer(o, false)
              return ok
            }
          }
          codec.releaseOutputBuffer(o, false)
          if ((info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) break
        }
      }
      return false
    } catch (e: Exception) {
      Log.w(TAG, "keyframe decode failed", e)
      return false
    } finally {
      try {
        codec.stop()
      } catch (e: Exception) {
        // already stopped
      }
      codec.release()
    }
  }

  private fun type(nal: ByteArray) = nal[0].toInt() and 0x1f

  /** NAL units without their start codes. */
  private fun split(b: ByteArray): List<ByteArray> {
    val starts = ArrayList<Int>()
    var i = 0
    while (i + 3 <= b.size) {
      if (b[i].toInt() == 0 && b[i + 1].toInt() == 0 && b[i + 2].toInt() == 1) {
        starts.add(i + 3)
        i += 3
      } else {
        i++
      }
    }
    val out = ArrayList<ByteArray>()
    for ((k, s) in starts.withIndex()) {
      var e = if (k + 1 < starts.size) starts[k + 1] - 3 else b.size
      while (e > s && b[e - 1].toInt() == 0) e--
      if (e > s) out.add(b.copyOfRange(s, e))
    }
    return out
  }

  private fun writeJpeg(image: Image, outPath: String): Boolean {
    val crop = image.cropRect
    val w = crop.width() and 1.inv()
    val h = crop.height() and 1.inv()
    if (w <= 0 || h <= 0 || image.planes.size < 3) return false
    val nv21 = ByteArray(w * h * 3 / 2)
    val (yp, up, vp) = Triple(image.planes[0], image.planes[1], image.planes[2])
    val yb = yp.buffer
    val ub = up.buffer
    val vb = vp.buffer
    var pos = 0
    for (row in 0 until h) {
      val base = (crop.top + row) * yp.rowStride + crop.left * yp.pixelStride
      for (col in 0 until w) nv21[pos++] = yb.get(base + col * yp.pixelStride)
    }
    for (row in 0 until h / 2) {
      val ub0 = (crop.top / 2 + row) * up.rowStride + (crop.left / 2) * up.pixelStride
      val vb0 = (crop.top / 2 + row) * vp.rowStride + (crop.left / 2) * vp.pixelStride
      for (col in 0 until w / 2) {
        nv21[pos++] = vb.get(vb0 + col * vp.pixelStride)
        nv21[pos++] = ub.get(ub0 + col * up.pixelStride)
      }
    }
    FileOutputStream(outPath.removePrefix("file://")).use { out ->
      YuvImage(nv21, ImageFormat.NV21, w, h, null).compressToJpeg(Rect(0, 0, w, h), 85, out)
    }
    return true
  }
}
