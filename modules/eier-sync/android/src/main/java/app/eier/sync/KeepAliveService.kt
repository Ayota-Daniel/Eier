package app.eier.sync

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

/**
 * « Veille » d'Eier : un service au premier plan qui ne fait RIEN, si ce n'est exister.
 *
 * Il affiche une notification discrète (importance minimale : pas d'icône dans la barre
 * d'état, pas de son) et maintient le processus de l'appli en vie. Beaucoup de surcouches
 * Android (Tecno/Infinix, Xiaomi, Oppo…) ferment de force les applis balayées des applis
 * récentes ou « nettoyées », ce qui efface leurs alarmes ; une appli qui a un service au
 * premier plan est en général épargnée. Aucun calcul, aucun réseau, aucun réveil
 * périodique : la consommation de batterie est négligeable.
 */
class KeepAliveService : Service() {

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val text = intent?.getStringExtra(EXTRA_TEXT) ?: prefs(this).getString(PREF_TEXT, null) ?: DEFAULT_TEXT
    val notification = build(this, text)
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
      } else {
        startForeground(NOTIFICATION_ID, notification)
      }
    } catch (_: Throwable) {
      // Démarrage refusé par le système (restriction d'arrière-plan) : on n'insiste pas.
      stopSelf()
      return START_NOT_STICKY
    }
    // Si Android tue le processus (mémoire), il relancera la veille dès que possible.
    return START_STICKY
  }

  companion object {
    private const val CHANNEL_ID = "veille"
    private const val NOTIFICATION_ID = 4242
    private const val EXTRA_TEXT = "text"
    private const val PREFS = "eier.veille"
    private const val PREF_ENABLED = "enabled"
    private const val PREF_TEXT = "text"
    private const val DEFAULT_TEXT = "Eier veille pour vous prévenir le jour J."

    fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun isEnabled(ctx: Context) = prefs(ctx).getBoolean(PREF_ENABLED, false)

    /** Active / désactive la veille (choix mémorisé, y compris après redémarrage du téléphone). */
    fun setEnabled(ctx: Context, enabled: Boolean, text: String?) {
      val editor = prefs(ctx).edit().putBoolean(PREF_ENABLED, enabled)
      if (text != null) editor.putString(PREF_TEXT, text)
      editor.apply()
      if (enabled) start(ctx, text) else ctx.stopService(Intent(ctx, KeepAliveService::class.java))
    }

    fun start(ctx: Context, text: String? = null) {
      val intent = Intent(ctx, KeepAliveService::class.java)
      if (text != null) intent.putExtra(EXTRA_TEXT, text)
      try {
        ContextCompat.startForegroundService(ctx, intent)
      } catch (_: Throwable) {
        // Android 12+ interdit de démarrer un service au premier plan depuis l'arrière-plan
        // hors exceptions (démarrage du téléphone, mise à jour…) : réessayé à l'ouverture.
      }
    }

    private fun build(ctx: Context, text: String): Notification {
      val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm.getNotificationChannel(CHANNEL_ID) == null) {
        val channel = NotificationChannel(CHANNEL_ID, "Veille des rappels", NotificationManager.IMPORTANCE_MIN).apply {
          description = "Notification discrète qui garde Eier actif pour que les rappels sonnent même appli fermée"
          setShowBadge(false)
        }
        nm.createNotificationChannel(channel)
      }
      val launch = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName)
      val pending = launch?.let {
        PendingIntent.getActivity(ctx, 0, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
      }
      var icon = ctx.resources.getIdentifier("notification_icon", "drawable", ctx.packageName)
      if (icon == 0) icon = ctx.applicationInfo.icon
      return NotificationCompat.Builder(ctx, CHANNEL_ID)
        .setSmallIcon(icon)
        .setContentTitle("Rappels d'incubation actifs")
        .setContentText(text)
        .setStyle(NotificationCompat.BigTextStyle().bigText(text))
        .setOngoing(true)
        .setSilent(true)
        .setShowWhen(false)
        .setPriority(NotificationCompat.PRIORITY_MIN)
        .setCategory(NotificationCompat.CATEGORY_SERVICE)
        .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
        .setContentIntent(pending)
        .build()
    }
  }
}
