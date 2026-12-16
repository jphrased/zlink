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
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import org.json.JSONObject

class ViewerModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ZLinkViewer")
    View(Viewer::class) {
      Events("onViewerState")
      Prop("packet") { view: Viewer, json: String -> view.update(json) }
      // "<seq>|camera|exterior" etc. Only the viewer's own public controls (window.zlinkViewer) can be called.
      Prop("command") { view: Viewer, cmd: String -> view.command(cmd) }
      // "full" = the viewer's own button bar; "wrap" = same bar, wrapping onto a second row instead of scrolling
      // (landscape cockpit: every button stays visible); "bare" = bar hidden (portrait Live has its own pill bar)
      Prop("chrome") { view: Viewer, mode: String -> view.setChrome(mode) }
      // Exterior framing: how far to pull the camera back from the viewer's own Exterior preset (1 = unchanged),
      // applied through the viewer's own OrbitControls zoom so the whole car fits a short, wide stage.
      Prop("fit") { view: Viewer, k: Double -> view.setFit(k) }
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
  private var chrome = "full"
  private var fit = 1.0
  private var pendingCmd: String? = null
  private var lastCmd = ""
  private var downX = 0f
  private var downY = 0f
  private var orbitSent = false
  private val onViewerState by EventDispatcher()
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
        if (ready) {
          view.evaluateJavascript(HOST_JS, null)
          applyChrome()
          applyFit()
          update(latest)
          pendingCmd?.let { pendingCmd = null; run(it) }
        }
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
    // Camera / X-Ray / Demo state goes back to the host (portrait pill bar, stage lighting) through this bridge.
    web.addJavascriptInterface(object {
      @JavascriptInterface
      fun state(json: String) { post { emit(json, false) } }
    }, "ZLinkHost")
    // Orbit/pinch gestures belong to the car: stop a parent ScrollView (portrait Live) from stealing the drag.
    // A real drag (not a tap on a viewer button) is reported once per gesture so the host can fade its floor ring.
    web.setOnTouchListener { v, e ->
      when (e.actionMasked) {
        MotionEvent.ACTION_DOWN -> { v.parent?.requestDisallowInterceptTouchEvent(true); downX = e.x; downY = e.y; orbitSent = false }
        MotionEvent.ACTION_MOVE -> if (!orbitSent && (Math.abs(e.x - downX) > ORBIT_PX || Math.abs(e.y - downY) > ORBIT_PX || e.pointerCount > 1)) {
          orbitSent = true
          emit(null, true)
        }
      }
      false
    }
    addView(web, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    web.loadUrl(url)
  }

  fun update(json: String) {
    latest = JSONObject(json).toString()
    if (ready && !disposed) web.evaluateJavascript("window.updateZLinkTelemetry($latest)", null)
  }

  /** "<seq>|camera|exterior" · "<seq>|xray|on" · "<seq>|demo|off". Unknown actions are ignored. */
  fun command(cmd: String) {
    if (cmd.isEmpty() || cmd == lastCmd) return
    lastCmd = cmd
    if (ready && !disposed) run(cmd) else pendingCmd = cmd
  }

  private fun run(cmd: String) {
    val parts = cmd.split('|')
    if (parts.size < 3) return
    val js = when (parts[1]) {
      "camera" -> if (parts[2] in CAMERAS) "window.zlinkViewer&&window.zlinkViewer.camera('${parts[2]}')" else null
      "xray" -> "window.zlinkViewer&&window.zlinkViewer.xray(${parts[2] == "on"})"
      "demo" -> "window.zlinkViewer&&window.zlinkViewer.demo(${parts[2] == "on"})"
      else -> null
    } ?: return
    web.evaluateJavascript(js, null)
  }

  fun setChrome(mode: String) {
    chrome = if (mode == "bare" || mode == "wrap") mode else "full"
    if (ready && !disposed) applyChrome()
  }

  private fun applyChrome() {
    web.evaluateJavascript("document.body.classList.toggle('zl-bare',${chrome == "bare"});document.body.classList.toggle('zl-wrap',${chrome == "wrap"})", null)
  }

  fun setFit(k: Double) {
    fit = if (k.isFinite()) k.coerceIn(0.5, 3.0) else 1.0
    if (ready && !disposed) applyFit()
  }

  private fun applyFit() {
    web.evaluateJavascript("window.__zlFit&&window.__zlFit($fit)", null)
  }

  private fun emit(json: String?, orbit: Boolean) {
    if (disposed) return
    val m = mutableMapOf<String, Any>("orbit" to orbit)
    if (json != null) try {
      val o = JSONObject(json)
      m["cam"] = o.optString("cam", "exterior")
      m["xray"] = o.optBoolean("xray")
      m["demo"] = o.optBoolean("demo")
      m["ready"] = o.optBoolean("ready")
      m["pick"] = o.optBoolean("pick")
    } catch (_: Exception) { return }
    onViewerState(m)
  }

  fun dispose() {
    if (disposed) return
    disposed = true
    ready = false
    removeView(web)
    web.destroy()
  }

  companion object {
    private const val TAG = "ZLinkViewer"
    private const val ORBIT_PX = 14f
    private val CAMERAS = setOf("exterior", "cockpit", "drivetrain")
    // Injected after load (shared/viewer stays untouched): reports which camera button was used and whether
    // X-Ray / Demo Pull are on, and adds the host-only "bare" style that hides the viewer's own button bar.
    private const val HOST_JS = """(function(){if(window.__zlHost)return;window.__zlHost=1;
var st=document.createElement('style');st.textContent='body.zl-bare #topbar{display:none!important}body.zl-wrap #topbar{flex-wrap:wrap!important;white-space:normal!important;overflow:visible!important;justify-content:center;background:rgba(19,28,46,.82)!important;border-color:rgba(148,163,184,.2)!important;border-radius:12px!important}body.zl-wrap .btn{border-radius:8px}';document.head.appendChild(st);
var cam='exterior',fit=1,cur=1;
function dolly(r){var c=document.querySelector('#canvas-container canvas');if(!c)return false;if(Math.abs(r-1)>0.002)c.dispatchEvent(new WheelEvent('wheel',{deltaY:100*Math.log(r)/-Math.log(0.95),deltaMode:0,bubbles:true,cancelable:true}));return true}
window.__zlFit=function(k){fit=k;if(cam!=='exterior')return;if(dolly(fit/cur))cur=fit;else setTimeout(function(){window.__zlFit(fit)},200)};
function diag(w){var c=document.querySelector('#canvas-container canvas');console.warn('[zlhost] '+w+' vp '+innerWidth+'x'+innerHeight+' canvas '+(c?c.clientWidth+'x'+c.clientHeight+' buf '+c.width+'x'+c.height:'none')+' dpr '+devicePixelRatio+' fit '+fit+' cur '+cur+' cam '+cam)}
diag('host');setTimeout(function(){diag('t+15s')},15000);
function send(pick){try{ZLinkHost.state(JSON.stringify({pick:!!pick,cam:cam,xray:!!document.querySelector('#btn-xray.active'),demo:!!document.querySelector('#btn-demo.active'),ready:!!window.zlinkViewer}))}catch(e){}}
document.addEventListener('click',function(e){var b=e.target&&e.target.closest&&e.target.closest('[data-cam]');if(b)cam=b.dataset.cam;setTimeout(function(){if(b&&cam==='exterior'){cur=1;if(dolly(fit))cur=fit}send(!!b)},0)},true);
var mo=new MutationObserver(function(){send(false)});['btn-xray','btn-demo'].forEach(function(id){var el=document.getElementById(id);if(el)mo.observe(el,{attributes:true,attributeFilter:['class']})});
send(false);})()"""
  }
}
