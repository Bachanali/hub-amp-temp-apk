package com.hubamptemp.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.Base64;
import android.view.View;
import android.view.WindowManager;
import android.view.animation.AlphaAnimation;
import android.view.animation.Animation;
import android.webkit.CookieManager;
import android.webkit.JsPromptResult;
import android.webkit.JsResult;
import android.webkit.SslErrorHandler;
import android.webkit.URLUtil;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import java.io.BufferedInputStream;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

import org.json.JSONObject;

/**
 * Hub Amp-Temp - locked-down (kiosk) shell around the dashboard.
 *
 * - No address bar / browser chrome: full screen, native splash, loading and error screens.
 * - Sensitive values are encrypted with the Android Keystore before being persisted.
 * - Navigation is restricted to the configured host.
 * - Mandatory self-update via version.json on GitHub (no "Later" option).
 */
public class MainActivity extends Activity {

    // Pages are served by LocalServer from the APK assets; data is proxied to the
    // real dashboard server (its address is encoded inside LocalServer).
    private static final String ALLOWED_HOST = "127.0.0.1";
    private String targetUrl;

    private static final long LOAD_TIMEOUT_MS = 25000L;
    private static final long AUTO_RETRY_GAP_MS = 1500L;

    private static final String PREFS = "hubamptemp_session";
    private static final String KEY_USERNAME = "account_id";
    private static final String KEY_PASSWORD = "secret";
    private static final String KEY_LAST_AUTO = "last_auto_login";
    private static final String KEY_COOKIES = "cookies";
    private static final String KEY_LAST_WEB_CLEAR = "last_web_clear";
    private static final String KEY_UPDATE_ATTEMPT = "last_update_attempt";
    private static final String KEY_UPDATE_ATTEMPT_CODE = "last_update_attempt_code";
    private static final long WEB_CLEAR_INTERVAL_MS = 30L * 24L * 60L * 60L * 1000L;

    private static final int MAX_AUTO_LOGIN = 3;
    private static final long AUTO_LOGIN_GAP_MS = 15000L;
    private static final int REQ_STORAGE = 41;
    private static final int REQ_SAVE_DOC = 44;
    private static final int REQ_INSTALL_PERMISSION = 45;

    private static final String[] UPDATE_URLS = {
            "https://api.github.com/repos/Bachanali/hub-amp-temp-apk/contents/version.json",
            "https://raw.githubusercontent.com/Bachanali/hub-amp-temp-apk/main/version.json"
    };

    private static final String MOBILE_USER_AGENT =
            "Mozilla/5.0 (Linux; Android 13; Pixel 7 Pro) AppleWebKit/537.36 "
                    + "(KHTML, like Gecko) Version/4.0 Chrome/120.0.0.0 Mobile Safari/537.36";

    /**
     * Runs on every page: keeps the site's mobile viewport (device-width) while allowing
     * pinch zoom and restores the encrypted sign-in on later launches.
     */
    private static final String PAGE_JS = """
            (function () {
              try {
                var c = 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no';
                function viewport() {
                  var m = null;
                  try { m = document.querySelector('meta[name="viewport"]'); } catch (e) {}
                  if (!m && document.head) {
                    m = document.createElement('meta');
                    m.setAttribute('name', 'viewport');
                    document.head.appendChild(m);
                  }
                  if (m && m.getAttribute('content') !== c) m.setAttribute('content', c);
                }
                if (document.readyState === 'loading') {
                  document.addEventListener('DOMContentLoaded', viewport, { once: true });
                } else {
                  viewport();
                }
                setTimeout(viewport, 250);

                if (typeof window.HubAppNative === 'undefined') return;

                // An explicit Logout means "forget me" on the next launch too.
                function hookLogout() {
                  var nodes = document.querySelectorAll(
                      'a.logout-link, button.logout-link, a[href*="logout"], button[href*="logout"]');
                  for (var i = 0; i < nodes.length; i++) {
                    var b = nodes[i];
                    if (b.__hubLogoutHooked) continue;
                    b.__hubLogoutHooked = 1;
                    b.addEventListener('click', function () {
                      try { window.HubAppNative.userLogout(); } catch (e) {}
                    }, true);
                  }
                }
                hookLogout();
                setTimeout(hookLogout, 400);

                // Login fields ko generic tarike se dhundo (id/name/type se).
                function findFields() {
                  var pw = document.querySelector('input[type="password"]');
                  if (!pw) return null;
                  var form = pw.form;
                  if (!form) {
                    var n = pw;
                    while (n && n !== document.body) { if (n.tagName === 'FORM') { form = n; break; } n = n.parentElement; }
                  }
                  if (!form) form = document;
                  var inputs = form.querySelectorAll('input');
                  var u = null;
                  for (var i = 0; i < inputs.length; i++) {
                    var it = inputs[i];
                    if (it === pw) continue;
                    var t = (it.type || '').toLowerCase();
                    if (t === 'password' || t === 'hidden' || t === 'submit' || t === 'button' || t === 'checkbox' || t === 'radio') continue;
                    u = it;   // last text/email/tel before password
                  }
                  if (!u) {
                    var all = document.querySelectorAll('input');
                    for (var i = 0; i < all.length; i++) {
                      var it = all[i];
                      if (it.type === 'password') continue;
                      var nm = ((it.name || '') + ' ' + (it.id || '')).toLowerCase();
                      if (/user|name|login|email|account|mobile/.test(nm)) { u = it; break; }
                    }
                  }
                  if (!u || !pw) return null;
                  if (!form || form === document) form = u.form || pw.form || document;
                  return { u: u, p: pw, form: form };
                }

                var c = findFields();
                if (!c) return;
                var u = c.u, p = c.p, form = c.form;

                // Credentials save: form submit, button click, Enter key, aur debounced
                // input change (JS-based login ke liye) - sab paths cover.
                if (!form.__hubSaveHooked) {
                  form.__hubSaveHooked = 1;
                  var saveNow = function () {
                    try {
                      if (u.value && p.value) window.HubAppNative.saveCredentials(u.value, p.value);
                    } catch (e) {}
                  };
                  var debounced = null;
                  function scheduleSave() {
                    if (debounced) clearTimeout(debounced);
                    debounced = setTimeout(saveNow, 800);
                  }
                  form.addEventListener('submit', saveNow, true);
                  u.addEventListener('input', scheduleSave);
                  p.addEventListener('input', scheduleSave);
                  var btns = form.querySelectorAll('button, input[type="submit"], input[type="button"]');
                  for (var i = 0; i < btns.length; i++) btns[i].addEventListener('click', function () { setTimeout(saveNow, 100); }, true);
                  u.addEventListener('keydown', function (e) { if (e.key === 'Enter') setTimeout(saveNow, 100); });
                  p.addEventListener('keydown', function (e) { if (e.key === 'Enter') setTimeout(saveNow, 100); });
                }

                // Tap-to-fill: saved username suggestion dikhao, select karne par dono
                // fields fill ho jayenge. Auto-submit NAHI hoga.
                try {
                  var su = window.HubAppNative.getSavedUsername();
                  var sp = window.HubAppNative.getSavedPassword();
                  if (su && sp && !u.__hubCredHooked) {
                    u.__hubCredHooked = 1;
                    var wrap = document.createElement('div');
                    wrap.style.cssText = 'position:absolute;z-index:99999;background:#071B33;border:1px solid #FFC93C;border-radius:8px;padding:8px 12px;cursor:pointer;color:#FFFFFF;font-size:14px;box-shadow:0 4px 12px rgba(0,0,0,.5);display:none;white-space:nowrap;';
                    wrap.textContent = 'Saved: ' + su;
                    document.body.appendChild(wrap);
                    function position() {
                      var r = u.getBoundingClientRect();
                      wrap.style.left = (r.left + window.scrollX) + 'px';
                      wrap.style.top = (r.bottom + window.scrollY + 4) + 'px';
                      wrap.style.minWidth = r.width + 'px';
                    }
                    u.addEventListener('focus', function () {
                      if (u.value && u.value !== su) return;
                      position();
                      wrap.style.display = 'block';
                    });
                    u.addEventListener('blur', function () { setTimeout(function () { wrap.style.display = 'none'; }, 180); });
                    wrap.addEventListener('mousedown', function (e) {
                      e.preventDefault();
                      u.value = su;
                      p.value = sp;
                      wrap.style.display = 'none';
                      u.dispatchEvent(new Event('input', { bubbles: true }));
                      p.dispatchEvent(new Event('input', { bubbles: true }));
                      u.focus();
                    });
                    window.addEventListener('resize', position);
                  }
                } catch (e) {}

                // Local pages hide the sidebar by default. Keep navigation visible.
                function openSidebar() {
                  try { localStorage.setItem('vfdMonitorSidebarHidden', 'false'); } catch (e) {}
                  try { document.documentElement.classList.remove('sidebar-hidden-init'); } catch (e) {}
                  var sh = document.getElementById('appShell');
                  if (sh) sh.classList.remove('sidebar-hidden');
                }
                openSidebar();
                setTimeout(openSidebar, 300);
              } catch (e) {}
            })();
            """;

    /**
     * Catch exports generated as Blob + <a download> and hand them to the native side,
     * so no browser "Save as" UI is ever shown.
     */
    private static final String EXPORT_HOOK_JS = """
            (function () {
              try {
                if (typeof window.HubAppNative === 'undefined') return;
                if (window.__hubExportHook) return;
                window.__hubExportHook = 1;
                var origCreate = URL.createObjectURL;
                var origClick = HTMLAnchorElement.prototype.click;
                var origDispatch = EventTarget.prototype.dispatchEvent;
                var pending = null;

                function send(blob, name) {
                  try {
                    var reader = new FileReader();
                    reader.onload = function () {
                      try {
                        var s = String(reader.result || '');
                        var i = s.indexOf(',');
                        var b64 = i >= 0 ? s.slice(i + 1) : s;
                        if (b64) window.HubAppNative.exportBlob(
                            name || 'hub_cargolift_export.xlsx', b64);
                      } catch (e) {}
                    };
                    reader.readAsDataURL(blob);
                  } catch (e) {}
                }

                URL.createObjectURL = function (blob) {
                  var url = origCreate.call(URL, blob);
                  try {
                    if (blob && typeof blob.size === 'number' && blob.size > 0
                        && blob.size < 60 * 1024 * 1024) {
                      var t = String(blob.type || '').toLowerCase();
                      if (t.indexOf('spreadsheet') >= 0 || t.indexOf('excel') >= 0
                          || t.indexOf('csv') >= 0 || t.indexOf('octet-stream') >= 0 || t === '') {
                        pending = blob;
                        var token = blob;
                        setTimeout(function () {
                          if (pending === token) {
                            pending = null;
                            send(token, 'hub_cargolift_export.xlsx');
                          }
                        }, 700);
                      }
                    }
                  } catch (e) {}
                  return url;
                };

                function take(anchor) {
                  try {
                    if (pending && anchor && anchor.tagName === 'A' && anchor.href
                        && String(anchor.href).indexOf('blob:') === 0) {
                      var blob = pending;
                      pending = null;
                      send(blob, anchor.download);
                    }
                  } catch (e) {}
                }

                HTMLAnchorElement.prototype.click = function () {
                  take(this);
                  return origClick.apply(this, arguments);
                };
                EventTarget.prototype.dispatchEvent = function (ev) {
                  if (ev && (ev.type === 'click' || ev.type === 'mousedown')) take(this);
                  return origDispatch.apply(this, arguments);
                };
              } catch (e) {}
            })();
            """;

    private LocalServer localServer;
    private WebView webView;
    private View splashOverlay;
    private View loadingView;
    private TextView loadingStatus;
    private ProgressBar loadingProgress;
    private View errorView;
    private TextView errorTitle;
    private TextView errorDetail;
    private Button retryButton;
    private SharedPreferences prefs;
    private SecureStore secure;

    private volatile boolean updateDownloading;
    private Uri updateDownloadedUri;
    private Uri pendingInstallUri;
    private boolean updateCheckRunning;
    private int remoteVersionCode;
    private AlertDialog updateDialog;
    private ProgressBar updateBar;
    private TextView updateStatusText;
    private Button updateDownloadBtn;
    private Button updateInstallBtn;
    private ConnectivityManager.NetworkCallback networkCallback;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private boolean errorShown;
    private boolean pageLoaded;
    private boolean loadFailed;
    private long lastBackPress;
    private long lastAttemptAt = -AUTO_RETRY_GAP_MS;
    private int autoLoginAttempts;

    private String[] pendingDownload;
    private String pendingExportName;
    private byte[] pendingExportBytes;
    private long lastNativeExportAt;
    private long lastInterceptedExportAt;
    private String exportSaveName;

    /** Export in-progress overlay (center donut + percent). */
    private View exportProgressOverlay;
    private ProgressBar exportProgressDonut;
    private TextView exportProgressText;
    private TextView exportProgressStatus;
    private boolean exportInProgress;
    private final Handler exportProgressHandler = new Handler(Looper.getMainLooper());
    private Runnable exportProgressAnimator;

    private final Runnable timeoutTask = () -> {
        if (!pageLoaded && !errorShown) {
            loadFailed = true;
            showError(getString(R.string.error_title), getString(R.string.error_timeout_detail));
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        // Screenshots / screen recording blocked so nothing sensitive can be captured.
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        setContentView(R.layout.activity_main);

        prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        secure = new SecureStore(this);

        webView = findViewById(R.id.webview);
        splashOverlay = findViewById(R.id.splash_overlay);
        ((TextView) findViewById(R.id.splash_version)).setText("v" + Version.NAME);
        loadingView = findViewById(R.id.loading_view);
        loadingStatus = findViewById(R.id.loading_status);
        loadingProgress = findViewById(R.id.loading_progress);

        exportProgressOverlay = findViewById(R.id.export_progress_overlay);
        exportProgressDonut = findViewById(R.id.export_progress_donut);
        exportProgressText = findViewById(R.id.export_progress_text);
        exportProgressStatus = findViewById(R.id.export_progress_status);
        errorView = findViewById(R.id.error_view);
        errorTitle = findViewById(R.id.error_title);
        errorDetail = findViewById(R.id.error_detail);
        retryButton = findViewById(R.id.retry_button);
        retryButton.setOnClickListener(v -> attemptLoad());

        applyFullscreen();

        // Local loopback server: serves the bundled pages and proxies only the data
        // API to the real dashboard server.
        try {
            localServer = new LocalServer(this);
            localServer.start();
            // Direct login page — no cached dashboard flash.
            targetUrl = "http://127.0.0.1:" + localServer.getPort() + "/login";
        } catch (Exception e) {
            targetUrl = null;
        }

        configureWebView();
        clearSessionOnLaunch();
        clearWebDataAlways();
        attemptLoad();
        fadeSplash();
        handler.postDelayed(this::checkForUpdate, 1200L);   // silent background check
    }

    /** Fade the in-activity splash into the branded loading view / dashboard. */
    private void fadeSplash() {
        splashOverlay.postDelayed(() -> {
            if (splashOverlay == null || splashOverlay.getVisibility() == View.GONE) return;
            AlphaAnimation fade = new AlphaAnimation(1f, 0f);
            fade.setDuration(320);
            fade.setFillAfter(true);
            fade.setAnimationListener(new Animation.AnimationListener() {
                @Override
                public void onAnimationStart(Animation animation) { }

                @Override
                public void onAnimationEnd(Animation animation) {
                    if (splashOverlay == null) return;
                    splashOverlay.clearAnimation();
                    splashOverlay.setVisibility(View.GONE);
                }

                @Override
                public void onAnimationRepeat(Animation animation) { }
            });
            splashOverlay.startAnimation(fade);
        }, 1600L);
        // Safety net: never let a transparent overlay keep swallowing touches.
        splashOverlay.postDelayed(() -> {
            if (splashOverlay != null) splashOverlay.setVisibility(View.GONE);
        }, 2050L);
    }

    // ---------------------------------------------------------------- web view

    @SuppressLint("SetJavaScriptEnabled")
    private void configureWebView() {
        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(webView, false);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        // True mobile mode: WebView device-width viewport, page ke desktop meta ko ignore karo.
        settings.setLoadWithOverviewMode(false);
        settings.setUseWideViewPort(false);
        settings.setSupportZoom(true);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        // Never let WebView remember or autofill the login credentials.
        settings.setSavePassword(false);
        settings.setSaveFormData(false);
        settings.setGeolocationEnabled(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setUserAgentString(MOBILE_USER_AGENT);
        // Cache 30 din tak rakho — page load fast aur data bachta hai.
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);

        webView.setHorizontalScrollBarEnabled(false);
        webView.setVerticalScrollBarEnabled(false);
        webView.setFilterTouchesWhenObscured(true);   // tap-jacking se bachav
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        webView.setLongClickable(true);
        webView.setOnLongClickListener(v -> true);   // no browser context menu
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            webView.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        }
        WebView.setWebContentsDebuggingEnabled(false);
        webView.addJavascriptInterface(new HubBridge(), "HubAppNative");

        webView.setWebViewClient(new WebViewClient() {

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri != null && isExportRequest(uri)) {
                    handleExportNavigation(uri);
                    return true;
                }
                return !allowNavigation(uri);
            }

            @Override
            @SuppressWarnings("deprecation")
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                Uri uri = Uri.parse(url);
                if (isExportRequest(uri)) {
                    handleExportNavigation(uri);
                    return true;
                }
                return !allowNavigation(uri);
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                pageLoaded = false;
                loadFailed = false;
                handler.removeCallbacks(timeoutTask);
                // Koi bhi load shuru ho to WebView chhupa do — Chromium error page kabhi na dikhe.
                webView.setVisibility(View.GONE);
                if (!errorShown) showLoading();
                inject(PAGE_JS);
                handler.postDelayed(timeoutTask, LOAD_TIMEOUT_MS);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (errorShown || loadFailed) return;
                // Browser ka apna error page (chrome-error://...) ya koi aur URL kabhi na dikhao.
                if (!isTargetUrl(url)) {
                    loadFailed = true;
                    showError(getString(R.string.error_title), getString(R.string.error_server_detail));
                    return;
                }
                pageLoaded = true;
                handler.removeCallbacks(timeoutTask);
                hideLoading(true);
                errorView.setVisibility(View.GONE);
                webView.setVisibility(View.VISIBLE);
                inject(PAGE_JS);
                inject(EXPORT_HOOK_JS);
                handler.postDelayed(() -> inject(EXPORT_HOOK_JS), 400L);
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request,
                                        WebResourceError error) {
                if (!request.isForMainFrame() && pageLoaded) return;
                loadFailed = true;
                handler.removeCallbacks(timeoutTask);
                showError(getString(R.string.error_title), describeError(error.getErrorCode()));
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request,
                                            WebResourceResponse response) {
                if (!request.isForMainFrame() && pageLoaded) return;
                int status = response.getStatusCode();
                if (status >= 400) {
                    loadFailed = true;
                    handler.removeCallbacks(timeoutTask);
                    showError(getString(R.string.error_title),
                            getString(R.string.error_http_detail, status));
                }
            }

            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                handler.cancel();
                loadFailed = true;
                handler.removeCallbacks(timeoutTask);
                showError(getString(R.string.error_title), getString(R.string.error_secure_detail));
            }

            @Override
            public boolean onRenderProcessGone(WebView view,
                                               android.webkit.RenderProcessGoneDetail detail) {
                loadFailed = true;
                showError(getString(R.string.error_title), getString(R.string.error_server_detail));
                return true;
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onJsAlert(WebView view, String url, String message, JsResult result) {
                new AlertDialog.Builder(MainActivity.this)
                        .setTitle(R.string.app_name)
                        .setMessage(message)
                        .setPositiveButton(android.R.string.ok, (d, w) -> result.confirm())
                        .setOnCancelListener(d -> result.cancel())
                        .show();
                return true;
            }

            @Override
            public boolean onJsConfirm(WebView view, String url, String message, JsResult result) {
                new AlertDialog.Builder(MainActivity.this)
                        .setTitle(R.string.app_name)
                        .setMessage(message)
                        .setPositiveButton(android.R.string.ok, (d, w) -> result.confirm())
                        .setNegativeButton(android.R.string.cancel, (d, w) -> result.cancel())
                        .setOnCancelListener(d -> result.cancel())
                        .show();
                return true;
            }

            @Override
            public boolean onJsPrompt(WebView view, String url, String message, String defaultValue,
                                      JsPromptResult result) {
                EditText input = new EditText(MainActivity.this);
                input.setText(defaultValue);
                new AlertDialog.Builder(MainActivity.this)
                        .setTitle(R.string.app_name)
                        .setMessage(message)
                        .setView(input)
                        .setPositiveButton(android.R.string.ok,
                                (d, w) -> result.confirm(input.getText().toString()))
                        .setNegativeButton(android.R.string.cancel, (d, w) -> result.cancel())
                        .setOnCancelListener(d -> result.cancel())
                        .show();
                return true;
            }
        });

        webView.setDownloadListener(this::startDownload);
    }

    /** Kiosk rule: only this project's host may be opened, and only inside this WebView. */
    /** Sirf yahi URL dashboard hai — baaki sab (browser error page bhi) native error ban jaye. */
    private static boolean isTargetUrl(String url) {
        if (url == null || url.startsWith("chrome-error:")) return false;
        Uri uri = Uri.parse(url);
        if (uri == null) return false;
        String scheme = uri.getScheme();
        if (!"http".equalsIgnoreCase(scheme) && !"https".equalsIgnoreCase(scheme)) return false;
        String host = uri.getHost();
        return host != null && host.equalsIgnoreCase(ALLOWED_HOST);
    }

    private boolean allowNavigation(Uri uri) {
        if (uri == null) return false;
        String scheme = uri.getScheme();
        if (!"http".equalsIgnoreCase(scheme) && !"https".equalsIgnoreCase(scheme)) {
            Toast.makeText(this, R.string.blocked_link, Toast.LENGTH_SHORT).show();
            return false;
        }
        String host = uri.getHost();
        if (host == null || !ALLOWED_HOST.equalsIgnoreCase(host)) {
            Toast.makeText(this, R.string.blocked_link, Toast.LENGTH_SHORT).show();
            return false;
        }
        return true;
    }

    /** The dashboard opens exports as a navigation (e.g. /reports/export). Capture it here
     *  and fetch from inside the WebView (JS fetch) so session cookies work. */
    private void handleExportNavigation(Uri uri) {
        String url = uri.toString();
        long now = System.currentTimeMillis();
        if (now - lastInterceptedExportAt < 1500L) return;
        lastInterceptedExportAt = now;
        String name = URLUtil.guessFileName(url, null, null);
        String lower = name.toLowerCase();
        if (!lower.endsWith(".xlsx") && !lower.endsWith(".xls")
                && !lower.endsWith(".csv")) {
            name = "hub_cargolift_export.xlsx";
        }
        exportSaveName = name;
        Toast.makeText(this, R.string.diag_export_seen, Toast.LENGTH_SHORT).show();
        inject(fetchExportJS(url, name));
        showExportOverlay();
    }

    /** JS that runs inside the WebView where session cookies are available. */
    private static String fetchExportJS(String url, String name) {
        String safeUrl = url.replace("\\", "\\\\").replace("'", "\\'");
        String safeName = name.replace("\\", "\\\\").replace("'", "\\'");
        return "" +
                "(function () {" +
                "  try {" +
                "    var u = '" + safeUrl + "';" +
                "    fetch(u, { credentials: 'include', redirect: 'follow' })" +
                "      .then(function (r) {" +
                "        if (!r.ok) throw new Error('HTTP ' + r.status);" +
                "        return r.blob();" +
                "      })" +
                "      .then(function (blob) {" +
                "        var reader = new FileReader();" +
                "        reader.onload = function () {" +
                "          try {" +
                "            var s = String(reader.result || '');" +
                "            var i = s.indexOf(',');" +
                "            var b64 = i >= 0 ? s.slice(i + 1) : s;" +
                "            if (b64) window.HubAppNative.exportBlob('" + safeName + "', b64);" +
                "          } catch (e) {}" +
                "        };" +
                "        reader.readAsDataURL(blob);" +
                "      })" +
                "      .catch(function (e) {});" +
                "  } catch (e) {}" +
                "})();";
    }

    private static boolean isExportRequest(Uri uri) {
        String path = uri.getPath();
        if (path == null) return false;
        String p = path.toLowerCase();
        return p.contains("export") || p.contains("download") || p.contains("excel")
                || p.contains("xlsx") || p.contains("csv") || p.contains("generate")
                || p.endsWith(".xlsx") || p.endsWith(".xls") || p.endsWith(".csv");
    }

    /** Show the center donut overlay and block taps on the browser until export finishes. */
    private void showExportOverlay() {
        if (exportInProgress) return;
        exportInProgress = true;
        if (exportProgressOverlay != null) exportProgressOverlay.setVisibility(View.VISIBLE);
        exportProgressDonut.setProgress(0);
        exportProgressText.setText("0%");
        exportProgressStatus.setText("Exporting…");
        startExportProgressAnimation();
        // Safety net: never leave the overlay stuck if the fetch silently fails.
        exportProgressHandler.postDelayed(() -> {
            if (exportInProgress) hideExportOverlay();
        }, 45000L);
    }

    /** Hide the overlay and re-enable the browser. */
    private void hideExportOverlay() {
        if (!exportInProgress) return;
        exportInProgress = false;
        exportProgressHandler.removeCallbacks(exportProgressAnimator);
        if (exportProgressDonut != null) exportProgressDonut.setProgress(100);
        if (exportProgressText != null) exportProgressText.setText("100%");
        if (exportProgressOverlay != null) exportProgressOverlay.setVisibility(View.GONE);
    }

    /** Animate the donut 0→90% while the WebView fetch runs in the background. */
    private void startExportProgressAnimation() {
        exportProgressHandler.removeCallbacks(exportProgressAnimator);
        final int[] p = {0};
        exportProgressAnimator = new Runnable() {
            @Override
            public void run() {
                if (!exportInProgress) return;
                if (p[0] < 90) {
                    p[0] += (p[0] < 40 ? 8 : 5);
                    if (p[0] > 90) p[0] = 90;
                    exportProgressDonut.setProgress(p[0]);
                    exportProgressText.setText(p[0] + "%");
                    exportProgressHandler.postDelayed(this, 260L);
                } else {
                    // Hold near-complete until the real fetch finishes.
                    exportProgressHandler.postDelayed(this, 600L);
                }
            }
        };
        exportProgressHandler.post(exportProgressAnimator);
    }

    private void inject(String js) {
        if (webView != null) webView.evaluateJavascript(js, null);
    }

    private void showLoading() {
        loadingView.clearAnimation();
        loadingView.setVisibility(View.VISIBLE);
        loadingStatus.setText(R.string.loading_status);
        loadingProgress.setVisibility(View.VISIBLE);
    }

    private void hideLoading(boolean animated) {
        loadingProgress.setVisibility(View.GONE);
        if (!animated || loadingView.getVisibility() == View.GONE) {
            loadingView.clearAnimation();
            loadingView.setVisibility(View.GONE);
            return;
        }
        AlphaAnimation fade = new AlphaAnimation(1f, 0f);
        fade.setDuration(260);
        fade.setFillAfter(true);
        fade.setAnimationListener(new Animation.AnimationListener() {
            @Override
            public void onAnimationStart(Animation animation) { }

            @Override
            public void onAnimationEnd(Animation animation) {
                loadingView.clearAnimation();
                loadingView.setVisibility(View.GONE);
            }

            @Override
            public void onAnimationRepeat(Animation animation) { }
        });
        loadingView.startAnimation(fade);
    }

    private String describeError(int code) {
        switch (code) {
            case WebViewClient.ERROR_HOST_LOOKUP:
            case WebViewClient.ERROR_CONNECT:
            case WebViewClient.ERROR_TIMEOUT:
            case WebViewClient.ERROR_TOO_MANY_REQUESTS:
            case WebViewClient.ERROR_IO:
            case WebViewClient.ERROR_PROXY_AUTHENTICATION:
            case WebViewClient.ERROR_REDIRECT_LOOP:
                return getString(R.string.error_server_detail);
            case WebViewClient.ERROR_FAILED_SSL_HANDSHAKE:
            case WebViewClient.ERROR_AUTHENTICATION:
            case WebViewClient.ERROR_UNSUPPORTED_AUTH_SCHEME:
                return getString(R.string.error_secure_detail);
            default:
                return getString(R.string.error_generic_detail);
        }
    }

    // ---------------------------------------------------------------- loading / session

    private void attemptLoad() {
        boolean wasError = errorShown;
        errorShown = false;
        pageLoaded = false;
        loadFailed = false;
        handler.removeCallbacks(timeoutTask);
        errorView.setVisibility(View.GONE);
        webView.setVisibility(View.GONE);
        showLoading();
        if (wasError) loadingStatus.setText(R.string.loading_retry);

        if (!isOnline()) {
            showError(getString(R.string.error_no_internet), getString(R.string.error_internet_detail));
            return;
        }

        if (targetUrl == null) {
            showError(getString(R.string.error_title), getString(R.string.error_generic_detail));
            return;
        }

        webView.stopLoading();
        webView.loadUrl(targetUrl);
        handler.postDelayed(timeoutTask, LOAD_TIMEOUT_MS);
    }

    private void showError(String title, String detail) {
        errorShown = true;
        pageLoaded = false;
        handler.removeCallbacks(timeoutTask);
        hideLoading(false);
        webView.stopLoading();
        webView.setVisibility(View.GONE);
        errorTitle.setText(title);
        errorDetail.setText(detail);
        errorView.setVisibility(View.VISIBLE);
    }

    /** Har launch par session mitao — fresh login (credentials tap-to-fill se). */
    private void clearSessionOnLaunch() {
        try {
            CookieManager cm = CookieManager.getInstance();
            cm.removeAllCookies(null);
            cm.flush();
            secure.remove(KEY_COOKIES);
        } catch (Exception ignored) { }
    }

    /** Har launch par cache/history/storage sab clear — direct login page dikhe. */
    private void clearWebDataAlways() {
        try {
            if (webView != null) {
                webView.clearCache(true);
                webView.clearHistory();
                webView.clearFormData();
                android.webkit.WebStorage.getInstance().deleteAllData();
            }
            CookieManager cm = CookieManager.getInstance();
            cm.removeAllCookies(null);
            cm.flush();
            prefs.edit().remove(KEY_LAST_WEB_CLEAR).apply();
        } catch (Exception ignored) {
            // best effort
        }
    }

    private boolean isOnline() {
        ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        if (cm == null) return false;
        Network network = cm.getActiveNetwork();
        if (network == null) return false;
        NetworkCapabilities caps = cm.getNetworkCapabilities(network);
        if (caps == null) return false;
        return caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
                || caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)
                || caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)
                || caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN);
    }

    // ---------------------------------------------------------------- downloads

    /** Regular WebView downloads go through DownloadManager. If the download looks like an
     *  export (xlsx/csv/etc.), capture it natively and open Android "Save As" instead. */
    private void startDownload(String url, String userAgent, String contentDisposition,
                               String mimeType, long contentLength) {
        if (url == null || !(url.startsWith("http://") || url.startsWith("https://"))) return;
        if (isExportUrl(url)) {
            Toast.makeText(this, R.string.diag_export_seen, Toast.LENGTH_SHORT).show();
            String name = URLUtil.guessFileName(url, contentDisposition, mimeType);
            String lower = name.toLowerCase();
            if (!lower.endsWith(".xlsx") && !lower.endsWith(".xls")
                    && !lower.endsWith(".csv")) {
                name = "hub_cargolift_export.xlsx";
            }
            exportSaveName = name;
            inject(fetchExportJS(url, name));
            showExportOverlay();
            return;
        }
        // Blob / navigation exports are already handled natively - skip DownloadManager.
        if (System.currentTimeMillis() - lastNativeExportAt < 1500L) return;
        try {
            DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
            req.setAllowedNetworkTypes(DownloadManager.Request.NETWORK_WIFI
                    | DownloadManager.Request.NETWORK_MOBILE);
            req.setAllowedOverMetered(true);
            req.setAllowedOverRoaming(true);
            if (mimeType != null && !mimeType.isEmpty()) req.setMimeType(mimeType);
            req.addRequestHeader("User-Agent", MOBILE_USER_AGENT);
            String cookieHeader = CookieManager.getInstance().getCookie(url);
            if (cookieHeader != null) req.addRequestHeader("Cookie", cookieHeader);
            req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS,
                    URLUtil.guessFileName(url, contentDisposition, mimeType));
            DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
            if (dm != null) dm.enqueue(req);
            Toast.makeText(this, R.string.download_started, Toast.LENGTH_SHORT).show();
        } catch (Exception e) {
            Toast.makeText(this, R.string.download_failed, Toast.LENGTH_SHORT).show();
        }
    }

    private boolean isExportUrl(String url) {
        if (url == null) return false;
        String l = url.toLowerCase();
        return l.contains("export") || l.contains("download") || l.contains("excel")
                || l.contains("xlsx") || l.contains("csv") || l.contains("generate")
                || l.endsWith(".xlsx") || l.endsWith(".xls") || l.endsWith(".csv");
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_INSTALL_PERMISSION) {
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED
                    && pendingInstallUri != null) {
                installApk(pendingInstallUri);
            }
            return;
        }
        if (requestCode != REQ_STORAGE) return;
        String[] job = pendingDownload;
        pendingDownload = null;
        if (job == null) return;
        if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
            // Re-enqueue if needed
        } else {
            Toast.makeText(this, R.string.download_failed, Toast.LENGTH_SHORT).show();
        }
    }

    // ---------------------------------------------------------------- native export

    /** Android's built-in Save As (system document picker), same as Hub Amp-Temp. */
    private void launchSaveAs(String name, byte[] bytes) {
        if (isFinishing() || isDestroyed()) return;
        Toast.makeText(this, R.string.diag_save_open, Toast.LENGTH_SHORT).show();
        pendingExportName = name;
        pendingExportBytes = bytes;
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(mimeFor(name));
        intent.putExtra(Intent.EXTRA_TITLE, name);
        intent.addFlags(Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
                | Intent.FLAG_GRANT_READ_URI_PERMISSION
                | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        try {
            startActivityForResult(intent, REQ_SAVE_DOC);
        } catch (Exception e) {
            pendingExportName = null;
            pendingExportBytes = null;
            Toast.makeText(this, R.string.export_failed, Toast.LENGTH_SHORT).show();
        }
    }

    @Override
    @SuppressWarnings("deprecation")
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_SAVE_DOC) {
            byte[] bytes = pendingExportBytes;
            String name = pendingExportName;
            pendingExportBytes = null;
            pendingExportName = null;
            if (resultCode != RESULT_OK || data == null || data.getData() == null || bytes == null) return;
            saveToUri(data.getData(), name, bytes);
            return;
        }
        if (requestCode == REQ_INSTALL_PERMISSION) {
            if (pendingInstallUri != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    && getPackageManager().canRequestPackageInstalls()) {
                installApk(pendingInstallUri);
            }
        }
    }

    private void saveToUri(Uri uri, String name, byte[] bytes) {
        new Thread(() -> {
            boolean ok = false;
            try (OutputStream os = getContentResolver().openOutputStream(uri)) {
                if (os != null) {
                    os.write(bytes);
                    os.flush();
                    ok = true;
                }
            } catch (Exception ignored) {
                ok = false;
            }
            final boolean saved = ok;
            final String shown = name == null ? "export" : name;
            runOnUiThread(() -> Toast.makeText(this,
                    saved ? getString(R.string.export_saved_system, shown)
                            : getString(R.string.export_failed),
                    Toast.LENGTH_LONG).show());
        }, "hub-export").start();
    }

    private static String mimeFor(String name) {
        String n = name.toLowerCase();
        if (n.endsWith(".xlsx")) {
            return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
        }
        if (n.endsWith(".db") || n.endsWith(".sqlite")) return "application/x-sqlite3";
        return "application/octet-stream";
    }

    // ---------------------------------------------------------------- self update

    /** Silent check against the public GitHub repo; the update option stays hidden unless
     *  a newer version actually exists. */
    private void checkForUpdate() {
        if (updateCheckRunning || (updateDialog != null && updateDialog.isShowing())) return;
        updateCheckRunning = true;
        new Thread(() -> {
          try {
            int tries = 0;
            while (tries < 3 && !updateDialogShown()) {
                tries++;
                HttpURLConnection conn = null;
                try {
                    String urlString = UPDATE_URLS[(tries - 1) % UPDATE_URLS.length]
                            + "?t=" + System.currentTimeMillis();
                    conn = (HttpURLConnection) new URL(urlString).openConnection();
                    conn.setConnectTimeout(12000);
                    conn.setReadTimeout(12000);
                    conn.setInstanceFollowRedirects(true);
                    conn.setRequestProperty("Accept", "application/vnd.github+json");
                    conn.setRequestProperty("User-Agent", "HubAmpTemp-App");
                    if (conn.getResponseCode() != HttpURLConnection.HTTP_OK) throw new IOException("http");
                    String body;
                    try (BufferedReader reader = new BufferedReader(
                            new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                        StringBuilder sb = new StringBuilder();
                        String line;
                        while ((line = reader.readLine()) != null) sb.append(line);
                        body = sb.toString();
                    }
                    JSONObject wrapper = new JSONObject(body);
                    String versionJson;
                    if (wrapper.has("content")) {
                        versionJson = new String(Base64.decode(
                                wrapper.getString("content").replace("\n", "").replace("\r", ""),
                                Base64.DEFAULT), StandardCharsets.UTF_8);
                    } else {
                        versionJson = body;
                    }
                    JSONObject json = new JSONObject(versionJson);
                    int remote = json.optInt("versionCode", 0);
                    if (remote <= Version.CODE) return;
                    final String name = json.optString("versionName", "");
                    final String notes = json.optString("notes", "");
                    final String apk = json.optString("apkUrl", "");
                    if (apk.isEmpty()) return;
                    // Only skip when we already tried to INSTALL this exact version recently.
                    long last = prefs.getLong(KEY_UPDATE_ATTEMPT, 0L);
                    int lastCode = prefs.getInt(KEY_UPDATE_ATTEMPT_CODE, -1);
                    if (last > 0L && lastCode == remote
                            && System.currentTimeMillis() - last < 2L * 60L * 1000L) return;
                    remoteVersionCode = remote;
                    runOnUiThread(() -> showUpdateDialog(name, notes, apk));
                    return;
                } catch (Exception ignored) {
                    // try next endpoint / mobile data may be slow
                } finally {
                    if (conn != null) conn.disconnect();
                }
            }
          } finally {
            updateCheckRunning = false;
          }
        }, "hub-update-check").start();
    }

    private boolean updateDialogShown() {
        return updateDialog != null && updateDialog.isShowing();
    }

    private void showUpdateDialog(String versionName, String notes, String apkUrl) {
        if (isFinishing() || isDestroyed()) return;
        View view = getLayoutInflater().inflate(R.layout.dialog_update, null);
        ((TextView) view.findViewById(R.id.update_version)).setText(
                getString(R.string.update_current_new, Version.NAME, versionName));
        ((TextView) view.findViewById(R.id.update_notes)).setText(notes);

        updateBar = view.findViewById(R.id.update_progress);
        updateStatusText = view.findViewById(R.id.update_status);
        updateDownloadBtn = view.findViewById(R.id.update_download);
        updateInstallBtn = view.findViewById(R.id.update_install);
        updateDownloading = false;
        updateDownloadedUri = null;
        updateBar.setProgress(0);
        updateStatusText.setText(R.string.update_status_ready);
        updateDownloadBtn.setEnabled(true);
        updateDownloadBtn.setVisibility(View.VISIBLE);
        updateInstallBtn.setVisibility(View.GONE);

        updateDownloadBtn.setOnClickListener(v -> startUpdateDownload(apkUrl, versionName));
        updateInstallBtn.setOnClickListener(v -> {
            if (updateDownloadedUri != null) promptInstall(updateDownloadedUri);
        });

        updateDialog = new AlertDialog.Builder(this).setView(view).create();
        updateDialog.setCancelable(false);   // mandatory: no Later, no outside dismiss
        updateDialog.setOnDismissListener(d -> updateDialog = null);
        updateDialog.show();
        // Mandatory update: start the download as soon as the popup appears.
        startUpdateDownload(apkUrl, versionName);
    }

    /**
     * Direct HTTP download (not DownloadManager): works on WiFi and mobile data alike,
     * even when Data Saver blocks the system download queue. Progress is rendered in the popup.
     */
    private void startUpdateDownload(String apkUrl, String versionName) {
        if (updateDownloading) return;
        updateDownloading = true;
        updateDownloadBtn.setEnabled(false);
        updateStatusText.setText(getString(R.string.update_status_downloading, 0));
        new Thread(() -> {
            String[] mirrors = {
                    apkUrl,
                    "https://cdn.jsdelivr.net/gh/Bachanali/hub-amp-temp-apk@main/HubAmpTemp.apk",
                    "https://github.com/Bachanali/hub-amp-temp-apk/raw/main/HubAmpTemp.apk"
            };
            File dir = new File(getFilesDir(), "updates");
            if (!dir.exists() && !dir.mkdirs()) {
                updateDownloading = false;
                return;
            }
            File target = new File(dir, "update.apk");
            for (String mirror : mirrors) {
                HttpURLConnection conn = null;
                try {
                    conn = (HttpURLConnection) new URL(mirror).openConnection();
                    conn.setConnectTimeout(30000);
                    conn.setReadTimeout(60000);
                    conn.setInstanceFollowRedirects(true);
                    conn.setRequestProperty("User-Agent", "HubAmpTemp-App");
                    if (conn.getResponseCode() != HttpURLConnection.HTTP_OK) throw new IOException("HTTP");
                    long total = conn.getContentLength();
                    try (InputStream in = new BufferedInputStream(conn.getInputStream());
                         OutputStream out = new FileOutputStream(target)) {
                        byte[] buf = new byte[64 * 1024];
                        long soFar = 0;
                        int n;
                        while ((n = in.read(buf)) != -1) {
                            out.write(buf, 0, n);
                            soFar += n;
                            final int pct = total > 0 ? (int) Math.min(100L, soFar * 100L / total) : -1;
                            runOnUiThread(() -> {
                                if (updateBar != null && updateStatusText != null && pct >= 0) {
                                    updateBar.setProgress(pct);
                                    updateStatusText.setText(getString(R.string.update_status_downloading, pct));
                                }
                            });
                        }
                        out.flush();
                    }
                    if (target.length() < 100000L) throw new IOException("short file");
                    // Never offer a stale/wrong APK: check the real versionCode inside it.
                    PackageInfo info = getPackageManager()
                            .getPackageArchiveInfo(target.getAbsolutePath(), 0);
                    if (info == null || info.versionCode < remoteVersionCode) {
                        throw new IOException("stale apk");
                    }
                    final Uri uri = Uri.parse("content://com.hubamptemp.app.fileprovider/updates/" + target.getName());
                    runOnUiThread(() -> {
                        updateBar.setProgress(100);
                        updateStatusText.setText(R.string.update_status_done);
                        updateDownloadBtn.setVisibility(View.GONE);
                        updateInstallBtn.setVisibility(View.VISIBLE);
                        updateDownloadedUri = uri;
                        handler.postDelayed(() -> promptInstall(uri), 350L);
                    });
                    updateDownloading = false;
                    return;
                } catch (Exception ignored) {
                    // try next mirror
                } finally {
                    if (conn != null) conn.disconnect();
                }
            }
            updateDownloading = false;
            runOnUiThread(() -> {
                updateStatusText.setText(R.string.update_status_failed);
                updateDownloadBtn.setEnabled(true);
            });
        }, "hub-update-download").start();
    }

    /** Copy the downloaded APK into app-private storage and share it through our FileProvider
     *  so the installer can always read it (no file:// exposure, no Downloads dependency). */
    private Uri toInstallUri(Uri downloaded) {
        if (downloaded == null) return null;
        try {
            File dir = new File(getFilesDir(), "updates");
            if (!dir.exists() && !dir.mkdirs()) return null;
            File target = new File(dir, "update.apk");
            try (java.io.InputStream in = getContentResolver().openInputStream(downloaded);
                 OutputStream out = new java.io.FileOutputStream(target)) {
                if (in == null) return null;
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                out.flush();
            }
            return Uri.parse("content://com.hubamptemp.app.fileprovider/updates/" + target.getName());
        } catch (Exception ignored) {
            return null;
        }
    }

    private void promptInstall(Uri downloaded) {
        Uri prepared = downloaded;
        if (prepared == null || !"content".equals(prepared.getScheme())) {
            prepared = toInstallUri(downloaded);
        }
        if (prepared == null) {
            Toast.makeText(this, R.string.update_failed, Toast.LENGTH_LONG).show();
            updateStatusText.setText(R.string.update_status_failed);
            return;
        }
        pendingInstallUri = prepared;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                && !getPackageManager().canRequestPackageInstalls()) {
            // Android 8+: "Install unknown apps" must be allowed for this app.
            try {
                Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getPackageName()));
                settings.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivityForResult(settings, REQ_INSTALL_PERMISSION);
            } catch (Exception e) {
                try {
                    startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES));
                } catch (Exception ignored) {
                    Toast.makeText(this, R.string.update_failed, Toast.LENGTH_LONG).show();
                }
            }
            return;
        }
        installApk(prepared);
    }

    private void installApk(Uri prepared) {
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(prepared, "application/vnd.android.package-archive");
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivity(intent);
            prefs.edit()
                    .putLong(KEY_UPDATE_ATTEMPT, System.currentTimeMillis())
                    .putInt(KEY_UPDATE_ATTEMPT_CODE, remoteVersionCode)
                    .apply();
            // The running process still has the OLD version compiled in. Let Android
            // finish the install, then die so the next launch uses the new APK.
            handler.postDelayed(() -> android.os.Process.killProcess(android.os.Process.myPid()),
                    2000L);
        } catch (Exception e) {
            Toast.makeText(this, R.string.update_failed, Toast.LENGTH_LONG).show();
        }
    }

    // ---------------------------------------------------------------- native bridge

    /** Exposed to the page as window.HubAppNative (JS thread - no UI work here). */
    private class HubBridge {

        @android.webkit.JavascriptInterface
        public String getSavedUsername() {
            return secure.get(KEY_USERNAME);
        }

        @android.webkit.JavascriptInterface
        public String getSavedPassword() {
            return secure.get(KEY_PASSWORD);
        }

        /** First sign-in: store encrypted values once. */
        @android.webkit.JavascriptInterface
        public void saveCredentials(String username, String password) {
            if (username == null || username.trim().isEmpty() || password == null || password.trim().isEmpty()) return;
            secure.put(KEY_USERNAME, username.trim());
            secure.put(KEY_PASSWORD, password);
            runOnUiThread(() -> Toast.makeText(MainActivity.this, "Sign-in saved", Toast.LENGTH_SHORT).show());
        }

        @android.webkit.JavascriptInterface
        public boolean allowAutoLogin() {
            if (autoLoginAttempts >= MAX_AUTO_LOGIN) return false;
            long last = prefs.getLong(KEY_LAST_AUTO, 0L);
            return System.currentTimeMillis() - last >= AUTO_LOGIN_GAP_MS;
        }

        @android.webkit.JavascriptInterface
        public void markAutoLogin() {
            autoLoginAttempts++;
            prefs.edit().putLong(KEY_LAST_AUTO, System.currentTimeMillis()).apply();
        }

        /** Export produced by the web app as a Blob: show the native Save As sheet. */
        @android.webkit.JavascriptInterface
        public void exportBlob(String name, String base64) {
            try {
                if (System.currentTimeMillis() - lastNativeExportAt < 1500L) {
                    // Debounced duplicate: still clear any stuck overlay.
                    MainActivity.this.hideExportOverlay();
                    return;
                }
                byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
                if (bytes.length == 0) {
                    MainActivity.this.hideExportOverlay();
                    return;
                }
                lastNativeExportAt = System.currentTimeMillis();
                String safe = (name == null || name.trim().isEmpty())
                        ? "hub_cargolift_export.xlsx" : name.trim();
                runOnUiThread(() -> {
                    Toast.makeText(MainActivity.this, R.string.diag_blob_seen, Toast.LENGTH_SHORT).show();
                    launchSaveAs(safe, bytes);
                    // Keep dim + donut visible until the Save As dialog covers the screen.
                    exportProgressHandler.postDelayed(MainActivity.this::hideExportOverlay, 150L);
                });
            } catch (Exception ignored) {
                hideExportOverlay();
            }
        }

        /** The user pressed Logout on purpose: forget the saved sign-in completely. */
        @android.webkit.JavascriptInterface
        public void userLogout() {
            secure.remove(KEY_USERNAME, KEY_PASSWORD, KEY_COOKIES);
            prefs.edit().remove(KEY_LAST_AUTO).apply();
            autoLoginAttempts = 0;
            CookieManager.getInstance().removeAllCookies(null);
            CookieManager.getInstance().flush();
        }
    }

    // ---------------------------------------------------------------- lifecycle

    @Override
    protected void onResume() {
        super.onResume();
        // Mandatory update: check on every launch / every return to the app.
        handler.postDelayed(this::checkForUpdate, 500L);
    }

    @Override
    protected void onStart() {
        super.onStart();
        ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        if (cm == null || networkCallback != null) return;
        networkCallback = new ConnectivityManager.NetworkCallback() {
            @Override
            public void onAvailable(Network network) {
                runOnUiThread(() -> {
                    if (errorShown) {
                        lastAttemptAt = -AUTO_RETRY_GAP_MS;
                        attemptLoad();
                    }
                });
            }
        };
        try {
            cm.registerNetworkCallback(
                    new NetworkRequest.Builder()
                            .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                            .build(),
                    networkCallback);
        } catch (RuntimeException ignored) {
            networkCallback = null;
        }
    }

    @Override
    protected void onStop() {
        ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        if (cm != null && networkCallback != null) {
            try {
                cm.unregisterNetworkCallback(networkCallback);
            } catch (RuntimeException ignored) {
                // not registered
            }
        }
        networkCallback = null;
        super.onStop();
    }

    @Override
    protected void onPause() {
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        if (updateDialog != null && updateDialog.isShowing()) {
            try {
                updateDialog.dismiss();
            } catch (Exception ignored) {
                // activity going away
            }
        }
        updateDialog = null;
        if (localServer != null) {
            localServer.stop();
            localServer = null;
        }
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (updateDialog != null && updateDialog.isShowing()) {
            Toast.makeText(this, R.string.update_required, Toast.LENGTH_SHORT).show();
            return;
        }
        if (SystemClock.elapsedRealtime() - lastBackPress < 2000) {
            super.onBackPressed();
            return;
        }
        lastBackPress = SystemClock.elapsedRealtime();
        Toast.makeText(this, R.string.exit_hint, Toast.LENGTH_SHORT).show();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) applyFullscreen();
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        applyFullscreen();
    }

    private void applyFullscreen() {
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                        | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
    }
}
