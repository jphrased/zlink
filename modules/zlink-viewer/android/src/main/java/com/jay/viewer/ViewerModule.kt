package com.jay.viewer

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.util.Log
import android.view.MotionEvent
import android.webkit.*
import androidx.webkit.WebViewAssetLoader
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.views.ExpoView
import org.json.JSONObject

class ViewerModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ZLinkViewer")
    View(Viewer::class) {
      Prop("packet") { view: Viewer, json: String -> view.update(json) }
      OnViewDestroys { view: Viewer -> view.dispose() }
    }
  }
}

@SuppressLint("ClickableViewAccessibility")
class Viewer(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  override val shouldUseAndroidLayout = true
  private val web = WebView(context)
  private var ready = false
  private var disposed = false
  private var latest = "{}"
  private val url = "https://appassets.androidplatform.net/assets/viewer/zlink-viewer.html?embed=1"

  init {
    val assets = WebViewAssetLoader.Builder()
      .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(context))
      .build()
    web.settings.apply {
      javaScriptEnabled = true
      allowFileAccess = false
      allowContentAccess = false
    }
    web.webViewClient = object : WebViewClient() {
      override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest) =
        assets.shouldInterceptRequest(request.url) ?: WebResourceResponse("text/plain", "UTF-8", null)
      override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true
      override fun onPageFinished(view: WebView, page: String) {
        Log.w(TAG, "page finished: $page")
        ready = page == url
        if (ready) update(latest)
      }
      override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
        Log.w(TAG, "load error ${error.errorCode} ${error.description} for ${request.url}")
      }
      // A WebGL renderer crash must not take the whole app down (Android kills the app when this isn't handled).
      override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
        Log.w(TAG, "viewer renderer gone; the twin is removed until the screen is reopened")
        dispose()
        return true
      }
    }
    // Viewer console lines land in logcat (tag ZLinkViewer). Log.w on purpose: release R8 strips Log.v/d/i (app.json).
    web.webChromeClient = object : WebChromeClient() {
      override fun onConsoleMessage(m: ConsoleMessage): Boolean {
        Log.w(TAG, "${m.messageLevel()} ${m.message()} (${m.sourceId()?.substringAfterLast('/')}:${m.lineNumber()})")
        return true
      }
    }
    web.setBackgroundColor(Color.rgb(12, 15, 20))
    // Orbit/pinch gestures belong to the car: stop a parent ScrollView (portrait Live) from stealing the drag.
    web.setOnTouchListener { v, e ->
      if (e.actionMasked == MotionEvent.ACTION_DOWN) v.parent?.requestDisallowInterceptTouchEvent(true)
      false
    }
    addView(web, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    web.loadUrl(url)
  }

  fun update(json: String) {
    latest = JSONObject(json).toString()
    if (ready && !disposed) web.evaluateJavascript("window.updateZLinkTelemetry($latest)", null)
  }

  fun dispose() {
    if (disposed) return
    disposed = true
    ready = false
    removeView(web)
    web.destroy()
  }

  companion object { private const val TAG = "ZLinkViewer" }
}
