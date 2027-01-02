package com.vuumbora.offerscreen

import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class OfferScreenModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("OfferScreen")

    Function("present") { channelId: String, tag: String, title: String, body: String ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      OfferScreen.present(context.applicationContext, channelId, tag, title, body)
    }

    Function("hold") { active: Boolean -> OfferScreen.hold(active) }

    Function("unlock") { OfferScreen.unlock() }
  }
}
