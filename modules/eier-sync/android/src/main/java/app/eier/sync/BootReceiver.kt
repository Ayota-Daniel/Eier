package app.eier.sync

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Relance la veille après un redémarrage du téléphone ou une mise à jour d'Eier,
 * si l'utilisateur l'a laissée activée. (Les rappels eux-mêmes sont reprogrammés au
 * démarrage par expo-notifications.)
 */
class BootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    when (intent.action) {
      Intent.ACTION_BOOT_COMPLETED,
      Intent.ACTION_MY_PACKAGE_REPLACED,
      "android.intent.action.QUICKBOOT_POWERON" ->
        if (KeepAliveService.isEnabled(context)) KeepAliveService.start(context)
    }
  }
}
