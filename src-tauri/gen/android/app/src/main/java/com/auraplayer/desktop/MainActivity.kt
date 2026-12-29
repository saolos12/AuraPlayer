package com.auraplayer.desktop

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebSettings
import android.webkit.WebView
import android.widget.FrameLayout
import androidx.activity.enableEdgeToEdge
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat

class MainActivity : TauriActivity() {
  private var webViewRef: WebView? = null
  private var auraBridgeRef: AuraBridge? = null
  private val mainHandler = Handler(Looper.getMainLooper())
  private val keepAliveRunnable = Runnable {
    if (AuraPlaybackService.shouldKeepWebViewAlive()) {
      val wv = webViewRef ?: return@Runnable
      wv.onResume()
      wv.resumeTimers()
      wv.dispatchWindowVisibilityChanged(View.VISIBLE)
    }
  }

  private class KeepAliveWebContainer(context: Context) : FrameLayout(context) {
    override fun dispatchWindowVisibilityChanged(visibility: Int) {
      val effective = if (visibility != View.VISIBLE && AuraPlaybackService.shouldKeepWebViewAlive()) {
        View.VISIBLE
      } else {
        visibility
      }
      super.dispatchWindowVisibilityChanged(effective)
    }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
        != PackageManager.PERMISSION_GRANTED
      ) {
        ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.POST_NOTIFICATIONS), 4702)
      }
    }
  }

  override fun setContentView(view: View?) {
    if (view is WebView) {
      val container = KeepAliveWebContainer(this)
      container.layoutParams = ViewGroup.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.MATCH_PARENT
      )
      container.addView(
        view,
        FrameLayout.LayoutParams(
          ViewGroup.LayoutParams.MATCH_PARENT,
          ViewGroup.LayoutParams.MATCH_PARENT
        )
      )
      super.setContentView(container)
    } else {
      super.setContentView(view)
    }
  }

  @SuppressLint("JavascriptInterface")
  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    webViewRef = webView
    webView.settings.mediaPlaybackRequiresUserGesture = false
    webView.settings.domStorageEnabled = true
    webView.settings.mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
    webView.settings.javaScriptCanOpenWindowsAutomatically = true
    CookieManager.getInstance().setAcceptCookie(true)
    CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true)
    val bridge = AuraBridge(this, webView)
    auraBridgeRef = bridge
    webView.addJavascriptInterface(bridge, "__AURA_ANDROID__")
  }

  override fun onRequestPermissionsResult(
    requestCode: Int,
    permissions: Array<out String>,
    grantResults: IntArray
  ) {
    super.onRequestPermissionsResult(requestCode, permissions, grantResults)
    if (requestCode == 4703) {
      val granted = grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED
      auraBridgeRef?.notifyVisualizerPermissionResult(granted)
    }
  }

  private fun scheduleKeepAlive(phase: String) {
    val active = AuraPlaybackService.shouldKeepWebViewAlive()
    Log.i("AuraYT", "keepAlive phase=$phase active=$active")
    if (active) {
      keepAliveRunnable.run()
      mainHandler.removeCallbacks(keepAliveRunnable)
      mainHandler.postDelayed(keepAliveRunnable, 100L)
      mainHandler.postDelayed(keepAliveRunnable, 450L)
    }
  }

  override fun onResume() {
    mainHandler.removeCallbacks(keepAliveRunnable)
    super.onResume()
  }

  override fun onPause() {
    super.onPause()
    scheduleKeepAlive("onPause")
  }

  override fun onStop() {
    super.onStop()
    scheduleKeepAlive("onStop")
  }

  override fun onDestroy() {
    auraBridgeRef?.releaseResources()
    auraBridgeRef = null
    mainHandler.removeCallbacks(keepAliveRunnable)
    super.onDestroy()
  }
}
