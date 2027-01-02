package com.vuumbora.offerscreen

import android.content.Intent
import expo.modules.notifications.service.ExpoFirebaseMessagingService

/**
 * Push de corrida nova. Com o app fora da frente o próprio Firebase mostraria um aviso comum, que não acende a tela nem abre
 * nada; por isso a mensagem é lida antes dele. Todas as outras seguem para o `expo-notifications` como sempre.
 */
class OfferMessagingService : ExpoFirebaseMessagingService() {
  @Suppress("OVERRIDE_DEPRECATION")
  override fun handleIntent(intent: Intent) {
    if (intent.getStringExtra("type") != "ride_new_offer") return super.handleIntent(intent)
    if (OfferScreen.visible) return // na frente, a tela já toca e mostra a oferta
    OfferScreen.present(
      applicationContext,
      intent.getStringExtra("gcm.notification.android_channel_id") ?: "corrida-nova",
      intent.getStringExtra("gcm.notification.tag") ?: "corrida-nova",
      intent.getStringExtra("gcm.notification.title") ?: "Nova corrida disponível",
      intent.getStringExtra("gcm.notification.body") ?: "Toque para ver os detalhes.",
    )
  }
}
