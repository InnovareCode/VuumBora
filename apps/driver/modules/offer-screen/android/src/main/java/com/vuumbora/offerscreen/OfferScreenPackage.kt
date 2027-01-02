package com.vuumbora.offerscreen

import android.app.Activity
import android.content.Context
import android.os.Bundle
import expo.modules.core.interfaces.Package
import expo.modules.core.interfaces.ReactActivityLifecycleListener

class OfferScreenPackage : Package {
  override fun createReactActivityLifecycleListeners(activityContext: Context): List<ReactActivityLifecycleListener> = listOf(
    object : ReactActivityLifecycleListener {
      override fun onCreate(activity: Activity, savedInstanceState: Bundle?) = OfferScreen.onCreate(activity)
      override fun onResume(activity: Activity) = OfferScreen.onResume(activity)
      override fun onPause(activity: Activity) = OfferScreen.onPause()
    },
  )
}
