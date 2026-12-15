package com.jay.viewer

import android.content.Context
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

class Viewer(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  override val shouldUseAndroidLayout = true
  private val web = WebView(context)
  private var ready = false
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
        ready = page == url
        if (ready) update(latest)
      }
    }
    addView(web, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    web.loadUrl(url)
  }

  fun update(json: String) {
    latest = JSONObject(json).toString()
    if (ready) web.evaluateJavascript("window.updateZLinkTelemetry($latest)", null)
  }

  fun dispose() {
    ready = false
    removeView(web)
    web.destroy()
  }
}
