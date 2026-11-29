package app.eier.sync

import android.accounts.Account
import android.content.ContentResolver
import android.content.Context
import android.os.Bundle
import android.provider.CalendarContract
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Petit module natif Eier : lit l'état de synchronisation des événements
 * dans le fournisseur d'agenda Android, et demande une synchro immédiate.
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
