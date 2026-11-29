package expo.modules.bamlantransfer

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Keeps the app process in the foreground (with a progress notification) while a long
 * transfer to a printer runs, so Android doesn't freeze it or cut its network when the
 * user switches to another app.
 */
class BamlanTransferModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("BamlanTransfer")

    /** Starts the service. Returns false if Android refused (the app wasn't in the foreground). */
    Function("start") { title: String, text: String ->
      return@Function TransferService.start(context, title, text)
    }

    /** progress: 0..100, or -1 for "working on it". */
    Function("update") { title: String, text: String, progress: Int ->
      TransferService.update(context, title, text, progress)
    }

    /** Stops the service; with a title, leaves a dismissable "done" or "failed" notification. */
    Function("stop") { title: String?, text: String? ->
      TransferService.stop(context, title, text)
    }
  }

  private val context
    get() = requireNotNull(appContext.reactContext) { "No React context" }
}
