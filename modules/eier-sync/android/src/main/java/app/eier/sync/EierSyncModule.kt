package app.eier.sync

import android.accounts.Account
import android.app.ActivityManager
import android.content.ComponentName
import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.CalendarContract
import android.provider.Settings
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Petit module natif Eier :
 * - lit l'état de synchronisation des événements dans le fournisseur d'agenda Android,
 *   et demande une synchro immédiate ;
 * - fiabilité des rappels : veille (service au premier plan minimal), exemption
 *   d'optimisation de batterie, écran « démarrage automatique » du constructeur, et
 *   détection des arrêts forcés (qui effacent les alarmes de l'appli).
 *
 * Un événement est considéré « synchronisé » avec le serveur (Google…) quand
 * il possède un _SYNC_ID (identifiant attribué par le serveur) et que DIRTY = 0.
 */
class EierSyncModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.AppContextLost()

  override fun definition() = ModuleDefinition {
    Name("EierSync")

    // Retourne, pour chaque id : { id, exists, synced, dirty, accountType }
    AsyncFunction("getEventsSyncStatus") { eventIds: List<String> ->
      eventIds.map { id -> statusOf(id) }
    }

    // Demande à Android de synchroniser maintenant le compte du calendrier.
    // Retourne le type de compte ("com.google", "LOCAL"…) ou null.
    AsyncFunction("requestCalendarSync") { calendarId: String ->
      val (name, type) = accountOf(calendarId) ?: return@AsyncFunction null
      if (type != CalendarContract.ACCOUNT_TYPE_LOCAL) {
        try {
          val extras = Bundle().apply {
            putBoolean(ContentResolver.SYNC_EXTRAS_MANUAL, true)
            putBoolean(ContentResolver.SYNC_EXTRAS_EXPEDITED, true)
          }
          ContentResolver.requestSync(Account(name, type), CalendarContract.AUTHORITY, extras)
        } catch (_: Throwable) {
          // best effort
        }
      }
      type
    }

    // ---- Fiabilité des rappels ------------------------------------------------

    Function("setKeepAlive") { enabled: Boolean, text: String? ->
      KeepAliveService.setEnabled(context, enabled, text)
    }

    Function("isKeepAliveEnabled") { KeepAliveService.isEnabled(context) }

    Function("isIgnoringBatteryOptimizations") {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return@Function true
      val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager
      pm.isIgnoringBatteryOptimizations(context.packageName)
    }

    // Boîte de dialogue Android « Autoriser Eier à toujours fonctionner en arrière-plan ? »
    Function("requestIgnoreBatteryOptimizations") {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return@Function false
      val direct = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${context.packageName}"))
      launch(direct) || launch(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
    }

    Function("hasAutostartSettings") { autostartIntents().isNotEmpty() }

    // Ouvre le premier écran constructeur qui accepte de s'ouvrir ; à défaut, la fiche de
    // l'appli dans les Paramètres Android (Batterie, Arrière-plan…).
    Function("openAutostartSettings") {
      autostartIntents().any { launch(it) } ||
        launch(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${context.packageName}")))
    }

    // Dernière fin du processus d'Eier (Android 11+) : { reason, timestamp, forceStop }.
    // forceStop = arrêt forcé (balayage des applis récentes sur certaines marques, nettoyeur,
    // « Forcer l'arrêt ») : Android a alors effacé toutes les alarmes de l'appli.
    Function("getLastExit") {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return@Function null
      val am = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
      val info = try {
        am.getHistoricalProcessExitReasons(context.packageName, 0, 1).firstOrNull()
      } catch (_: Throwable) {
        null
      } ?: return@Function null
      mapOf(
        "reason" to info.reason,
        "timestamp" to info.timestamp.toDouble(),
        // REASON_USER_REQUESTED = 10, REASON_USER_STOPPED = 16 (Android 15)
        "forceStop" to (info.reason == 10 || info.reason == 16)
      )
    }
  }

  private fun launch(intent: Intent): Boolean {
    val activity = appContext.currentActivity
    return try {
      if (activity != null) activity.startActivity(intent)
      else context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      true
    } catch (_: Throwable) {
      false
    }
  }

  /** Écrans « démarrage automatique / arrière-plan » des constructeurs présents sur le téléphone. */
  private fun autostartIntents(): List<Intent> {
    val candidates = listOf(
      "com.miui.securitycenter" to "com.miui.permcenter.autostart.AutoStartManagementActivity",
      "com.transsion.phonemaster" to "com.cyin.himgr.autostart.AutoStartActivity",
      "com.coloros.safecenter" to "com.coloros.safecenter.permission.startup.StartupAppListActivity",
      "com.coloros.safecenter" to "com.coloros.safecenter.startupapp.StartupAppListActivity",
      "com.oppo.safe" to "com.oppo.safe.permission.startup.StartupAppListActivity",
      "com.vivo.permissionmanager" to "com.vivo.permissionmanager.activity.BgStartUpManagerActivity",
      "com.iqoo.secure" to "com.iqoo.secure.ui.phoneoptimize.AddWhiteListActivity",
      "com.huawei.systemmanager" to "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity",
      "com.huawei.systemmanager" to "com.huawei.systemmanager.optimize.process.ProtectActivity",
      "com.hihonor.systemmanager" to "com.hihonor.systemmanager.startupmgr.ui.StartupNormalAppListActivity",
      "com.oneplus.security" to "com.oneplus.security.chainlaunch.view.ChainLaunchAppListActivity",
      "com.asus.mobilemanager" to "com.asus.mobilemanager.autostart.AutoStartActivity",
      "com.samsung.android.lool" to "com.samsung.android.sm.battery.ui.BatteryActivity",
    )
    // Attention : Intent.resolveActivity() renvoie le composant demandé sans vérifier qu'il
    // existe ; on interroge donc le PackageManager.
    return candidates.mapNotNull { (pkg, cls) ->
      val intent = Intent().setComponent(ComponentName(pkg, cls))
      try {
        if (context.packageManager.resolveActivity(intent, 0) != null) intent else null
      } catch (_: Throwable) {
        null
      }
    }
  }

  private fun accountOf(calendarId: String): Pair<String, String>? {
    val cal = calendarId.toLongOrNull() ?: return null
    context.contentResolver.query(
      CalendarContract.Calendars.CONTENT_URI,
      arrayOf(CalendarContract.Calendars.ACCOUNT_NAME, CalendarContract.Calendars.ACCOUNT_TYPE),
      "${CalendarContract.Calendars._ID} = ?",
      arrayOf(cal.toString()),
      null
    )?.use { c ->
      if (c.moveToFirst()) return Pair(c.getString(0) ?: "", c.getString(1) ?: "")
    }
    return null
  }

  private fun statusOf(id: String): Map<String, Any?> {
    val eventId = id.toLongOrNull()
    val base = mutableMapOf<String, Any?>("id" to id, "exists" to false, "synced" to false, "dirty" to false, "accountType" to null)
    if (eventId == null) return base
    try {
      context.contentResolver.query(
        CalendarContract.Events.CONTENT_URI,
        arrayOf(
          CalendarContract.Events._SYNC_ID,
          CalendarContract.Events.DIRTY,
          CalendarContract.Events.DELETED,
          CalendarContract.Events.ACCOUNT_TYPE
        ),
        "${CalendarContract.Events._ID} = ?",
        arrayOf(eventId.toString()),
        null
      )?.use { c ->
        if (c.moveToFirst()) {
          val syncId = c.getString(0)
          val dirty = c.getInt(1) != 0
          val deleted = c.getInt(2) != 0
          base["exists"] = !deleted
          base["dirty"] = dirty
          base["synced"] = !deleted && !syncId.isNullOrEmpty() && !dirty
          base["accountType"] = c.getString(3)
        }
      }
    } catch (_: Throwable) {
      // permission retirée, etc.
    }
    return base
  }
}
