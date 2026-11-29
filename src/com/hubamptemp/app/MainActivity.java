package com.hubamptemp.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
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

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

import org.json.JSONObject;

/**
 * Hub Amp-Temp - locked-down (kiosk) shell around the Hub Amp &amp; Temp web app.
 *
 * - No address bar / browser chrome: full screen, native splash, loading and error screens.
 * - The Flask session cookie is kept by the WebView and additionally backed up to prefs.
 * - Username + password are saved on the first sign-in and re-submitted automatically if the
 *   session is ever missing or expired. An explicit Logout forgets them.
 * - Mobile layout + pinch zoom, and only this project's host can be navigated to.
 */
public class MainActivity extends Activity {

    // The address is kept obfuscated so the public repository never shows the web app URL.
    private static final String HOST_ENC = "MXN0LWluc3RhbmNlLnRhaWw1YjkyNzkudHMubmV0";
    private static final String PATH_ENC = "SHViX2FtcF90ZW1w";
    private static final String TARGET_URL = "https://" + decode(HOST_ENC) + "/" + decode(PATH_ENC) + "/";
    private static final String ALLOWED_HOST = decode(HOST_ENC);

    private static String decode(String value) {
        return new String(Base64.decode(value, Base64.DEFAULT), StandardCharsets.UTF_8);
    }
    private static final long LOAD_TIMEOUT_MS = 25000L;
    private static final long AUTO_RETRY_GAP_MS = 1500L;

    private static final String PREFS = "hub_amp_temp_session";
    private static final String KEY_USERNAME = "username";
    private static final String KEY_PASSWORD = "password";
    private static final String KEY_LAST_AUTO = "last_auto_login";
    private static final String KEY_COOKIES = "cookies";

    private static final int MAX_AUTO_LOGIN = 3;
    private static final long AUTO_LOGIN_GAP_MS = 15000L;
    private static final int REQ_STORAGE = 41;
    private static final int REQ_SAVE_DOC = 44;
    private static final int REQ_INSTALL_PERMISSION = 45;

    private static final String UPDATE_URL =
            "https://raw.githubusercontent.com/Bachanali/hub-amp-temp-apk/main/version.json";

    private static final String MOBILE_USER_AGENT =
            "Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 "
                    + "(KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";

    /**
     * Runs on every page: keeps the site's mobile viewport (device-width) while allowing
     * pinch zoom, remembers credentials typed on the sign-in page, and auto-signs in later.
     */
    private static final String PAGE_JS = """
            (function () {
              try {
                var c = 'width=device-width, initial-scale=1, minimum-scale=0.2, maximum-scale=6';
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

                // Sign-in page only (Flask redirects here with ?next=/).
                var u = document.getElementById('username');
                var p = document.getElementById('password');
                if (!u || !p) return;
                var form = u.form || p.form || document.querySelector('form');
                if (!form) return;

                if (!form.__hubSaveHooked) {
                  form.__hubSaveHooked = 1;
                  form.addEventListener('submit', function () {
                    try {
                      if (u.value && p.value) window.HubAppNative.saveCredentials(u.value, p.value);
                    } catch (e) {}
                  }, true);
                }

                if (location.pathname.indexOf('/login') < 0) return;
                if (u.value || p.value) return;
                if (!window.HubAppNative.allowAutoLogin()) return;
                var su = window.HubAppNative.getSavedUsername();
                var sp = window.HubAppNative.getSavedPassword();
                if (!su || !sp) return;
                u.value = su;
                p.value = sp;
                window.HubAppNative.markAutoLogin();
                if (form.requestSubmit) form.requestSubmit(); else form.submit();
              } catch (e) {}
            })();
            """;

    /**
     * Catch exports generated as Blob + <a download> and hand them to the native side,
     * so no browser "Save as" UI is ever shown. The site's own click still runs, but the
     * WebView download is ignored by startDownload() while a native save is pending.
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
                            name || 'hub_amp_temp_export.xlsx', b64);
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
                        // Fallback for libraries that click via dispatchEvent or window.open.
                        setTimeout(function () {
                          if (pending === token) {
                            pending = null;
                            send(token, 'hub_amp_temp_export.xlsx');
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

    private long updateDownloadId = -1L;
    private Uri updateDownloadedUri;
    private Uri pendingInstallUri;
    private boolean updateCheckRunning;
    private AlertDialog updateDialog;
    private ProgressBar updateBar;
    private TextView updateStatusText;
    private Button updateDownloadBtn;
    private Button updateInstallBtn;
    private ConnectivityManager.NetworkCallback networkCallback;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private boolean errorShown;
    private boolean pageLoaded;
    private long lastBackPress;
    private long lastAttemptAt = -AUTO_RETRY_GAP_MS;
    private int autoLoginAttempts;

    private String[] pendingDownload;
    private String pendingExportName;
    private byte[] pendingExportBytes;
    private long lastNativeExportAt;
    private long lastInterceptedExportAt;
    private long exportDownloadId = -1L;
    private String exportSaveName;
    private String lastFetchError;

    /** Polls DownloadManager and renders 0-100% inside the update popup. */
    private final Runnable updateProgressTask = new Runnable() {
        @Override
        public void run() {
            if (updateDialog == null || !updateDialog.isShowing() || updateDownloadId < 0L) return;
            DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
            if (dm == null) return;
            DownloadManager.Query query = new DownloadManager.Query();
            query.setFilterById(updateDownloadId);
            Cursor cursor = dm.query(query);
            if (cursor != null) {
                try {
                    if (cursor.moveToFirst()) {
                        int status = cursor.getInt(cursor.getColumnIndex(DownloadManager.COLUMN_STATUS));
                        long soFar = cursor.getLong(cursor.getColumnIndex(
                                DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR));
                        long total = cursor.getLong(cursor.getColumnIndex(
                                DownloadManager.COLUMN_TOTAL_SIZE_BYTES));
                        int pct = total > 0 ? (int) Math.min(100L, soFar * 100L / total) : 0;
                        updateBar.setProgress(pct);
                        updateStatusText.setText(getString(R.string.update_status_downloading, pct));
                        if (status == DownloadManager.STATUS_SUCCESSFUL) {
                            Uri downloaded = dm.getUriForDownloadedFile(updateDownloadId);
                            updateDownloadedUri = downloaded;
                            updateDownloadId = -1L;
                            updateBar.setProgress(100);
                            updateStatusText.setText(R.string.update_status_done);
                            updateDownloadBtn.setVisibility(View.GONE);
                            updateInstallBtn.setVisibility(View.VISIBLE);
                            handler.postDelayed(() -> promptInstall(downloaded), 350L);
                            return;
                        }
                        if (status == DownloadManager.STATUS_FAILED) {
                            updateDownloadId = -1L;
                            updateStatusText.setText(R.string.update_status_failed);
                            updateDownloadBtn.setEnabled(true);
                            return;
                        }
                    }
                } catch (Exception ignored) {
                    // query failed - try again on the next tick
                } finally {
                    cursor.close();
                }
            }
            handler.postDelayed(this, 400L);
        }
    };

    /** Polls the export download (DownloadManager handles slow servers and retries). */
    private final Runnable exportPollTask = new Runnable() {
        @Override
        public void run() {
            if (exportDownloadId < 0L) return;
            DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
            if (dm == null) return;
            DownloadManager.Query query = new DownloadManager.Query();
            query.setFilterById(exportDownloadId);
            Cursor cursor = dm.query(query);
            if (cursor != null) {
                try {
                    if (cursor.moveToFirst()) {
                        int status = cursor.getInt(cursor.getColumnIndex(DownloadManager.COLUMN_STATUS));
                        if (status == DownloadManager.STATUS_SUCCESSFUL) {
                            Uri uri = dm.getUriForDownloadedFile(exportDownloadId);
                            byte[] data = readAll(uri);
                            exportDownloadId = -1L;
                            final byte[] bytes = data;
                            final String name = exportSaveName;
                            runOnUiThread(() -> {
                                if (bytes == null) {
                                    Toast.makeText(MainActivity.this,
                                            getString(R.string.diag_fetch_failed, "download failed"),
                                            Toast.LENGTH_LONG).show();
                                } else {
                                    lastNativeExportAt = System.currentTimeMillis();
                                    Toast.makeText(MainActivity.this,
                                            getString(R.string.diag_export_ready, bytes.length / 1024),
                                            Toast.LENGTH_SHORT).show();
                                    launchSaveAs(name, bytes);
                                }
                            });
                            return;
                        }
                        if (status == DownloadManager.STATUS_FAILED) {
                            exportDownloadId = -1L;
                            runOnUiThread(() -> Toast.makeText(MainActivity.this,
                                    getString(R.string.diag_fetch_failed, "download failed"),
                                    Toast.LENGTH_LONG).show());
                            return;
                        }
                    }
                } catch (Exception ignored) {
                    // query failed - try again on the next tick
                } finally {
                    cursor.close();
                }
            }
            handler.postDelayed(this, 600L);
        }
    };

    private final Runnable timeoutTask = () -> {
        if (!pageLoaded && !errorShown) {
            showError(getString(R.string.error_title), getString(R.string.error_timeout_detail));
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        setContentView(R.layout.activity_main);

        prefs = getSharedPreferences(PREFS, MODE_PRIVATE);

        webView = findViewById(R.id.webview);
        splashOverlay = findViewById(R.id.splash_overlay);
        ((TextView) findViewById(R.id.splash_version)).setText("v" + Version.NAME);
        loadingView = findViewById(R.id.loading_view);
        loadingStatus = findViewById(R.id.loading_status);
        loadingProgress = findViewById(R.id.loading_progress);
        errorView = findViewById(R.id.error_view);
        errorTitle = findViewById(R.id.error_title);
        errorDetail = findViewById(R.id.error_detail);
        retryButton = findViewById(R.id.retry_button);
        retryButton.setOnClickListener(v -> attemptLoad());

        applyFullscreen();
        restoreSessionCookie();
        configureWebView();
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
        cookies.setAcceptThirdPartyCookies(webView, true);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setLoadWithOverviewMode(false);
        settings.setUseWideViewPort(true);
        settings.setSupportZoom(true);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setGeolocationEnabled(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setUserAgentString(MOBILE_USER_AGENT);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);

        webView.setHorizontalScrollBarEnabled(false);
        webView.setVerticalScrollBarEnabled(false);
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

            /** Capture export responses at the network layer so the Android Save As sheet
             *  opens no matter how the web app triggers the export (link, fetch or Blob). */
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view,
                                                               WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null || !isExportRequest(uri)) return null;
                long now = System.currentTimeMillis();
                if (now - lastInterceptedExportAt < 1500L) return null;
                lastInterceptedExportAt = now;

                byte[] bytes = downloadBytes(uri.toString(), MOBILE_USER_AGENT);
                if (bytes == null) return null;

                String name = URLUtil.guessFileName(uri.toString(), null, null);
                String lower = name.toLowerCase();
                if (!lower.endsWith(".xlsx") && !lower.endsWith(".xls")
                        && !lower.endsWith(".csv")) {
                    name = "hub_amp_temp_export.xlsx";
                }
                final String saveName = name;
                runOnUiThread(() -> {
                    lastNativeExportAt = System.currentTimeMillis();
                    Toast.makeText(MainActivity.this,
                            getString(R.string.diag_export_ready, bytes.length / 1024),
                            Toast.LENGTH_SHORT).show();
                    launchSaveAs(saveName, bytes);
                });
                return new WebResourceResponse(mimeFor(saveName), "UTF-8",
                        new java.io.ByteArrayInputStream(bytes));
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                pageLoaded = false;
                handler.removeCallbacks(timeoutTask);
                if (!errorShown) showLoading();
                inject(PAGE_JS);
                handler.postDelayed(timeoutTask, LOAD_TIMEOUT_MS);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (errorShown) return;
                pageLoaded = true;
                handler.removeCallbacks(timeoutTask);
                hideLoading(true);
                errorView.setVisibility(View.GONE);
                webView.setVisibility(View.VISIBLE);
                inject(PAGE_JS);
                inject(EXPORT_HOOK_JS);
                handler.postDelayed(() -> inject(EXPORT_HOOK_JS), 400L);
                saveSessionCookie();
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request,
                                        WebResourceError error) {
                if (!request.isForMainFrame()) return;
                showError(getString(R.string.error_title), describeError(error.getErrorCode()));
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request,
                                            WebResourceResponse response) {
                if (!request.isForMainFrame()) return;
                int status = response.getStatusCode();
                if (status >= 400) {
                    showError(getString(R.string.error_title),
                            getString(R.string.error_http_detail, status));
                }
            }

            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                handler.cancel();
                showError(getString(R.string.error_title), getString(R.string.error_secure_detail));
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
     *  before the WebView can start its own download, and open Android's Save As instead. */
    private void handleExportNavigation(Uri uri) {
        String url = uri.toString();
        long now = System.currentTimeMillis();
        if (now - lastInterceptedExportAt < 1500L) return;
        lastInterceptedExportAt = now;
        Toast.makeText(this, R.string.diag_export_seen, Toast.LENGTH_SHORT).show();
        String name = URLUtil.guessFileName(url, null, null);
        String lower = name.toLowerCase();
        if (!lower.endsWith(".xlsx") && !lower.endsWith(".xls")
                && !lower.endsWith(".csv")) {
            name = "hub_amp_temp_export.xlsx";
        }
        fetchAndSave(name, url, MOBILE_USER_AGENT);
    }

    private static boolean isExportRequest(Uri uri) {
        String path = uri.getPath();
        if (path == null) return false;
        String p = path.toLowerCase();
        return p.contains("export") || p.contains("download") || p.contains("excel")
                || p.contains("xlsx") || p.contains("csv") || p.contains("generate")
                || p.endsWith(".xlsx") || p.endsWith(".xls") || p.endsWith(".csv");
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
        long now = SystemClock.elapsedRealtime();
        if (now - lastAttemptAt < AUTO_RETRY_GAP_MS) return;
        lastAttemptAt = now;

        boolean wasError = errorShown;
        errorShown = false;
        pageLoaded = false;
        handler.removeCallbacks(timeoutTask);
        errorView.setVisibility(View.GONE);
        webView.setVisibility(View.VISIBLE);
        showLoading();
        if (wasError) loadingStatus.setText(R.string.loading_retry);

        if (!isOnline()) {
            showError(getString(R.string.error_no_internet), getString(R.string.error_internet_detail));
            return;
        }

        webView.stopLoading();
        webView.loadUrl(TARGET_URL);
        handler.postDelayed(timeoutTask, LOAD_TIMEOUT_MS);
    }

    private void showError(String title, String detail) {
        errorShown = true;
        pageLoaded = false;
        handler.removeCallbacks(timeoutTask);
        hideLoading(false);
        webView.setVisibility(View.GONE);
        errorTitle.setText(title);
        errorDetail.setText(detail);
        errorView.setVisibility(View.VISIBLE);
    }

    /** Backup of the Flask session cookie, restored once at cold start. */
    private void saveSessionCookie() {
        String cookies = CookieManager.getInstance().getCookie(TARGET_URL);
        if (cookies != null && !cookies.isEmpty()) {
            prefs.edit().putString(KEY_COOKIES, cookies).apply();
        }
    }

    private void restoreSessionCookie() {
        String saved = prefs.getString(KEY_COOKIES, "");
        if (saved == null || saved.isEmpty()) return;
        CookieManager cm = CookieManager.getInstance();
        for (String part : saved.split(";")) {
            String cookie = part.trim();
            if (cookie.contains("=")) cm.setCookie(TARGET_URL, cookie);
        }
        cm.flush();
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

    /** Every export (server-side or Blob) goes through Android's own Save As sheet.
     *  Server-side downloads are fetched here with the session cookie so no browser
     *  download UI or Downloads notification ever appears. */
    private void startDownload(String url, String userAgent, String contentDisposition,
                               String mimeType, long contentLength) {
        if (url == null || !(url.startsWith("http://") || url.startsWith("https://"))) return;
        // A Blob export was already handed to the native Save As sheet by the JS hook.
        if (System.currentTimeMillis() - lastNativeExportAt < 1500L) return;
        String name = URLUtil.guessFileName(url, contentDisposition, mimeType);
        fetchAndSave(name, url, userAgent);
    }

    /** Synchronous GET with the current session cookie. Called from a background thread. */
    private byte[] downloadBytes(String url, String userAgent) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setConnectTimeout(20000);
            conn.setReadTimeout(120000);
            conn.setInstanceFollowRedirects(true);
            conn.setRequestProperty("User-Agent",
                    userAgent != null && !userAgent.isEmpty() ? userAgent : MOBILE_USER_AGENT);
            conn.setRequestProperty("Accept", "*/*");
            conn.setRequestProperty("Referer", TARGET_URL);
            String cookies = CookieManager.getInstance().getCookie(url);
            if (cookies != null && !cookies.isEmpty()) {
                conn.setRequestProperty("Cookie", cookies);
            }
            int status = conn.getResponseCode();
            if (status != HttpURLConnection.HTTP_OK) {
                lastFetchError = "HTTP " + status;
                return null;
            }
            String type = conn.getContentType();
            if (type != null && type.toLowerCase().contains("text/html")) {
                lastFetchError = "login page returned";
                return null;
            }
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            try (InputStream in = conn.getInputStream()) {
                byte[] buf = new byte[16384];
                int n, total = 0;
                while ((n = in.read(buf)) > 0) {
                    total += n;
                    if (total > 60 * 1024 * 1024) return null;
                    out.write(buf, 0, n);
                }
            }
            byte[] result = out.toByteArray();
            return result.length > 0 ? result : null;
        } catch (Exception e) {
            lastFetchError = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private byte[] readAll(Uri uri) {
        if (uri == null) return null;
        try (InputStream in = getContentResolver().openInputStream(uri)) {
            if (in == null) return null;
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            byte[] data = out.toByteArray();
            return data.length > 0 ? data : null;
        } catch (Exception ignored) {
            return null;
        }
    }

    /** Download through DownloadManager (it waits for slow reports and retries), then
     *  hand the finished file to Android's Save As sheet. */
    /** Fetch from inside the app process (works through Tailscale VPN) with a long timeout. */
    private void fetchAndSave(String name, String url, String userAgent) {
        new Thread(() -> {
            lastFetchError = null;
            final byte[] bytes = downloadBytes(url, userAgent);
            runOnUiThread(() -> {
                if (bytes == null) {
                    String reason = lastFetchError == null ? "unknown" : lastFetchError;
                    Toast.makeText(this, getString(R.string.diag_fetch_failed, reason),
                            Toast.LENGTH_LONG).show();
                } else {
                    lastNativeExportAt = System.currentTimeMillis();
                    Toast.makeText(this, getString(R.string.diag_export_ready, bytes.length / 1024),
                            Toast.LENGTH_SHORT).show();
                    launchSaveAs(name, bytes);
                }
            });
        }, "hub-export-fetch").start();
    }

    private void enqueueDownload(String url, String name, String mimeType) {
        try {
            DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
            if (mimeType != null && !mimeType.isEmpty()) req.setMimeType(mimeType);
            req.addRequestHeader("User-Agent", MOBILE_USER_AGENT);
            String cookieHeader = CookieManager.getInstance().getCookie(url);
            if (cookieHeader != null) req.addRequestHeader("Cookie", cookieHeader);
            req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
            DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
            if (dm != null) dm.enqueue(req);
            Toast.makeText(this, R.string.download_started, Toast.LENGTH_SHORT).show();
        } catch (Exception e) {
            Toast.makeText(this, R.string.download_failed, Toast.LENGTH_SHORT).show();
        }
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
            enqueueDownload(job[0], job[1], job[2]);
        } else {
            Toast.makeText(this, R.string.download_failed, Toast.LENGTH_SHORT).show();
        }
    }

    // ---------------------------------------------------------------- native export

    /** Android's built-in Save As (system document picker), same as Hub Cargolift. */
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
     *  a newer version actually exists (and the user has not dismissed this one). */
    private void checkForUpdate() {
        if (updateCheckRunning || (updateDialog != null && updateDialog.isShowing())) return;
        updateCheckRunning = true;
        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                URL url = new URL(UPDATE_URL + "?t=" + System.currentTimeMillis());
                conn = (HttpURLConnection) url.openConnection();
                conn.setConnectTimeout(8000);
                conn.setReadTimeout(8000);
                if (conn.getResponseCode() != HttpURLConnection.HTTP_OK) return;
                String body;
                try (BufferedReader reader = new BufferedReader(
                        new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                    StringBuilder sb = new StringBuilder();
                    String line;
                    while ((line = reader.readLine()) != null) sb.append(line);
                    body = sb.toString();
                }
                JSONObject json = new JSONObject(body);
                int remote = json.optInt("versionCode", 0);
                if (remote <= Version.CODE) return;
                final String name = json.optString("versionName", "");
                final String notes = json.optString("notes", "");
                final String apk = json.optString("apkUrl", "");
                if (apk.isEmpty()) return;
                runOnUiThread(() -> showUpdateDialog(name, notes, apk));
            } catch (Exception ignored) {
                // offline / GitHub unreachable: fail silently
            } finally {
                if (conn != null) conn.disconnect();
                updateCheckRunning = false;
            }
        }, "hub-update-check").start();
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
        updateDownloadId = -1L;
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
        updateDialog.setOnDismissListener(d -> {
            handler.removeCallbacks(updateProgressTask);
            updateDialog = null;
        });
        updateDialog.show();
        // Mandatory update: start the download as soon as the popup appears.
        startUpdateDownload(apkUrl, versionName);
    }

    private void startUpdateDownload(String apkUrl, String versionName) {
        if (updateDownloadId >= 0L) return;
        updateDownloadBtn.setEnabled(false);
        updateStatusText.setText(getString(R.string.update_status_downloading, 0));
        try {
            DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
            if (dm == null) return;
            DownloadManager.Request req = new DownloadManager.Request(Uri.parse(apkUrl));
            req.setMimeType("application/vnd.android.package-archive");
            req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS,
                    "HubAmpTemp_v" + versionName + ".apk");
            updateDownloadId = dm.enqueue(req);
            handler.removeCallbacks(updateProgressTask);
            handler.post(updateProgressTask);
        } catch (Exception e) {
            updateStatusText.setText(R.string.update_status_failed);
            updateDownloadBtn.setEnabled(true);
        }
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
        Uri prepared = toInstallUri(downloaded);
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
        } catch (Exception e) {
            Toast.makeText(this, R.string.update_failed, Toast.LENGTH_LONG).show();
        }
    }

    // ---------------------------------------------------------------- native bridge

    /** Exposed to the page as window.HubAppNative (JS thread - no UI work here). */
    private class HubBridge {

        @android.webkit.JavascriptInterface
        public String getSavedUsername() {
            return prefs.getString(KEY_USERNAME, "");
        }

        @android.webkit.JavascriptInterface
        public String getSavedPassword() {
            return prefs.getString(KEY_PASSWORD, "");
        }

        /** Called on the very first sign-in - remember the credentials once. */
        @android.webkit.JavascriptInterface
        public void saveCredentials(String username, String password) {
            if (username == null || username.isEmpty() || password == null || password.isEmpty()) return;
            prefs.edit().putString(KEY_USERNAME, username).putString(KEY_PASSWORD, password).apply();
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
                if (System.currentTimeMillis() - lastNativeExportAt < 1500L) return;
                byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
                if (bytes.length == 0) return;
                lastNativeExportAt = System.currentTimeMillis();
                String safe = (name == null || name.trim().isEmpty())
                        ? "hub_amp_temp_export.xlsx" : name.trim();
                runOnUiThread(() -> {
                    Toast.makeText(MainActivity.this, R.string.diag_blob_seen,
                            Toast.LENGTH_SHORT).show();
                    launchSaveAs(safe, bytes);
                });
            } catch (Exception ignored) {
                // invalid blob - nothing to save
            }
        }

        /** The user pressed Logout on purpose: forget the saved sign-in completely. */
        @android.webkit.JavascriptInterface
        public void userLogout() {
            prefs.edit()
                    .remove(KEY_USERNAME)
                    .remove(KEY_PASSWORD)
                    .remove(KEY_LAST_AUTO)
                    .remove(KEY_COOKIES)
                    .apply();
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
        saveSessionCookie();
        CookieManager.getInstance().flush();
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
        if (!errorShown && webView != null && webView.canGoBack()) {
            webView.goBack();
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
