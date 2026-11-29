package expo.modules.bamlanbackground

import android.util.Log
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext

/**
 * React Native stops JS timers while the app is in the background, unless a headless JS
 * task runs. Printer connections need their timers (MQTT keep-alive, reconnects), so while
 * a background service runs, a do-nothing task (registered in index.ts) stays active.
 */
object KeepAlive {
  const val TASK = "BamlanKeepAlive"
  private var holders = 0
  private var taskId: Int? = null

  fun acquire(ctx: ReactContext) = UiThreadUtil.runOnUiThread {
    holders++
    val tasks = HeadlessJsTaskContext.getInstance(ctx)
    if (taskId?.let { tasks.isTaskRunning(it) } == true) return@runOnUiThread
    try {
      taskId = tasks.startTask(HeadlessJsTaskConfig(TASK, Arguments.createMap(), 0, true))
    } catch (e: Exception) {
      Log.w("BamlanBackground", "could not keep JS timers running", e)
    }
  }

  fun release(ctx: ReactContext) = UiThreadUtil.runOnUiThread {
    if (holders > 0) holders--
    if (holders > 0) return@runOnUiThread
    val id = taskId ?: return@runOnUiThread
    taskId = null
    try {
      val tasks = HeadlessJsTaskContext.getInstance(ctx)
      if (tasks.isTaskRunning(id)) tasks.finishTask(id)
    } catch (e: Exception) {
      Log.w("BamlanBackground", "could not end the keep-alive task", e)
    }
  }
}
