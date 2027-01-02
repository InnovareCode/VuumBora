package com.vuumbora.offerscreen

import android.annotation.SuppressLint
import android.app.Activity
import android.app.KeyguardManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.view.WindowManager
import androidx.core.app.NotificationCompat
import java.lang.ref.WeakReference

/**
 * Corrida nova com o celular bloqueado ou a tela apagada: acende a tela e abre o app por cima do bloqueio, como uma ligação.
 * O app só fica por cima do bloqueio enquanto há oferta; fora disso o celular continua protegido.
 */
internal object OfferScreen {
  private const val NOTIFICATION_ID = 0 // o do expo-notifications e o do FCM: com a mesma etiqueta, um aviso substitui o outro
  private const val TIMEOUT_MS = 20_000L
  /** Se a tela da oferta nunca abrir para dizer que terminou, o app sai de cima do bloqueio sozinho. */
  private const val SAFETY_MS = 30_000L
  private const val WAKE_AFTER_MS = 1_200L
  private const val WAKE_MS = 10_000L

  private val main = Handler(Looper.getMainLooper())
  private val release = Runnable { setOverLock(false) }
  private var overLock = false
  private var activity = WeakReference<Activity>(null)

  @Volatile
  var visible = false
    private set

  fun onCreate(created: Activity) {
    activity = WeakReference(created)
    if (overLock) apply(created)
  }

  fun onResume(resumed: Activity) {
    activity = WeakReference(resumed)
    visible = true
  }

  fun onPause() {
    visible = false
  }

  fun present(context: Context, channelId: String, tag: String, title: String, body: String) {
    main.post {
      setOverLock(true)
      main.postDelayed(release, SAFETY_MS)
      notify(context, channelId, tag, title, body)
      wakeIfStillDark(context)
    }
  }

  /** A tela da oferta está (ou deixou de estar) aberta: é ela que manda a partir daqui. */
  fun hold(active: Boolean) {
    main.post { setOverLock(active) }
  }

  /** Aceita a corrida, o motorista precisa do celular destravado: pede a senha ali mesmo, ou destrava direto se não houver. */
  fun unlock() {
    main.post {
      val current = activity.get() ?: return@post
      val keyguard = current.getSystemService(KeyguardManager::class.java)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && keyguard.isKeyguardLocked) keyguard.requestDismissKeyguard(current, null)
    }
  }

  private fun setOverLock(value: Boolean) {
    main.removeCallbacks(release)
    overLock = value
    activity.get()?.let(::apply)
  }

  @Suppress("DEPRECATION")
  private fun apply(target: Activity) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
      target.setShowWhenLocked(overLock)
      target.setTurnScreenOn(overLock)
      return
    }
    val flags = WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
    if (overLock) target.window.addFlags(flags) else target.window.clearFlags(flags)
  }

  @SuppressLint("MissingPermission") // sem a permissão de avisos o sistema ignora a chamada, e a tela ainda acende
  private fun notify(context: Context, channelId: String, tag: String, title: String, body: String) {
    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return
    val open = PendingIntent.getActivity(context, 0, launch, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    val meta = context.packageManager.getApplicationInfo(context.packageName, PackageManager.GET_META_DATA).metaData
    val icon = meta?.getInt("expo.modules.notifications.default_notification_icon") ?: 0
    val color = meta?.getInt("expo.modules.notifications.default_notification_color") ?: 0
    val builder = NotificationCompat.Builder(context, channelId)
      .setSmallIcon(if (icon != 0) icon else context.applicationInfo.icon)
      .setContentTitle(title)
      .setContentText(body)
      .setCategory(NotificationCompat.CATEGORY_CALL)
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setAutoCancel(true)
      .setTimeoutAfter(TIMEOUT_MS)
      .setContentIntent(open)
      .setFullScreenIntent(open, true)
    if (color != 0) builder.setColor(context.getColor(color))
    context.getSystemService(NotificationManager::class.java).notify(tag, NOTIFICATION_ID, builder.build())
  }

  /**
   * Há celular em que o sistema não abre a tela sozinho (permissão negada, economia de bateria do fabricante): aí acendemos nós.
   * Só depois de um instante: com a tela já acesa e sem bloqueio, o Android troca a abertura por uma faixa no topo.
   */
  @Suppress("DEPRECATION")
  private fun wakeIfStillDark(context: Context) {
    val power = context.getSystemService(PowerManager::class.java)
    main.postDelayed({
      if (overLock && !power.isInteractive) {
        power.newWakeLock(PowerManager.SCREEN_BRIGHT_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP, "vuumbora:corrida-nova").acquire(WAKE_MS)
      }
    }, WAKE_AFTER_MS)
  }
}
