package com.hubamptemp.app;

import android.content.Context;
import android.content.res.AssetManager;
import android.util.Base64;
import android.util.Log;
import android.webkit.CookieManager;

import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Tiny loopback HTTP server.
 *
 * - Pages and static files are served from the APK assets, so the UI always renders,
 *   even when the server is down.
 * - Everything else (/api/..., exports, dynamic endpoints) is proxied to the real
 *   dashboard server, so data still comes from the live API.
 */
public final class LocalServer {

    private static final String TAG = "HubLocalServer";

    // Encoded like the rest of the app: the public repository never shows the address.
    private static final String UPSTREAM_ENC = "Mi4uKilgdXVrKS53MzQpLjs0OT90LjszNm84Y2htY3QuKXQ0Py5gYm5uaQ==";

    private static String decode(String value) {
        byte[] raw = Base64.decode(value, Base64.NO_WRAP);
        byte[] out = new byte[raw.length];
        for (int i = 0; i < raw.length; i++) out[i] = (byte) (raw[i] ^ 0x5A);
        return new String(out, StandardCharsets.UTF_8);
    }

    private static final String UPSTREAM = decode(UPSTREAM_ENC);

    private static final Map<String, String> PAGE_ROUTES = new HashMap<>();

    static {
        String[] indexRoutes = {"/", "/dashboard"};
        for (String route : indexRoutes) PAGE_ROUTES.put(route, "index.html");
        PAGE_ROUTES.put("/login", "login.html");
        PAGE_ROUTES.put("/units", "units.html");
        PAGE_ROUTES.put("/units/add", "unit_form.html");
        PAGE_ROUTES.put("/departments", "departments.html");
        PAGE_ROUTES.put("/departments/add", "department_form.html");
        PAGE_ROUTES.put("/machines", "machines.html");
        PAGE_ROUTES.put("/machines/add", "machine_form.html");
        PAGE_ROUTES.put("/devices", "devices.html");
        PAGE_ROUTES.put("/devices/add", "device_form.html");
        PAGE_ROUTES.put("/readings", "readings.html");
        PAGE_ROUTES.put("/readings/add", "reading_form.html");
        PAGE_ROUTES.put("/reports", "reports.html");
        PAGE_ROUTES.put("/users", "users.html");
        PAGE_ROUTES.put("/users/add", "user_form.html");
        PAGE_ROUTES.put("/settings", "settings.html");
        PAGE_ROUTES.put("/technicians", "technicians.html");
        PAGE_ROUTES.put("/technicians/add", "technician_form.html");
        PAGE_ROUTES.put("/templates", "templates.html");
        PAGE_ROUTES.put("/templates/add", "template_form.html");
    }

    private final Context context;
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private ServerSocket serverSocket;
    private Thread acceptThread;
    private volatile boolean running;
    private int port;

    public LocalServer(Context context) {
        this.context = context.getApplicationContext();
    }

    public void start() throws IOException {
        serverSocket = new ServerSocket(0, 64, InetAddress.getByName("127.0.0.1"));
        port = serverSocket.getLocalPort();
        running = true;
        acceptThread = new Thread(this::acceptLoop, "hub-local-accept");
        acceptThread.setDaemon(true);
        acceptThread.start();
    }

    public int getPort() {
        return port;
    }

    public void stop() {
        running = false;
        try {
            if (serverSocket != null) serverSocket.close();
        } catch (IOException ignored) {
            // closing anyway
        }
        pool.shutdownNow();
    }

    // ---------------------------------------------------------------- accept loop

    private void acceptLoop() {
        while (running) {
            try {
                final Socket socket = serverSocket.accept();
                pool.execute(() -> handle(socket));
            } catch (IOException e) {
                if (running) Log.w(TAG, "accept failed", e);
            }
        }
    }

    private void handle(Socket socket) {
        try (Socket s = socket) {
            s.setSoTimeout(60000);
            InputStream in = new BufferedInputStream(s.getInputStream());
            OutputStream out = new BufferedOutputStream(s.getOutputStream());

            Request req = readRequest(in);
            if (req == null) return;

            boolean readOnly = "GET".equals(req.method) || "HEAD".equals(req.method);

            if (readOnly && req.path.startsWith("/static/")) {
                if (serveAsset(req.path.substring(1), req, out)) return;
                writeSimple(out, 404, "text/plain", "not found".getBytes(StandardCharsets.UTF_8));
                return;
            }

            // /api/login → translate to the live server's form POST /login.
            if ("/api/login".equals(req.path) && "POST".equals(req.method)) {
                handleApiLogin(req, out);
                return;
            }

            // /api/branding → return local defaults (no server call needed).
            if ("/api/branding".equals(req.path) && readOnly) {
                writeSimple(out, 200, "application/json; charset=utf-8",
                        ("{\"name\":\"Hub Amp-Temp\",\"label\":\"Amp & Temperature Monitoring\",\"logo\":null}")
                                .getBytes(StandardCharsets.UTF_8));
                return;
            }

            // /api/page?route=X → fetch the real rendered page from the live server.
            if ("/api/page".equals(req.path) && readOnly) {
                handleApiPage(req, out);
                return;
            }

            // ID detail pages use the generic shell; the route comes from the URL.
            if (readOnly && isDetailPath(req.path)) {
                if (serveAsset("detail.html", req, out)) return;
                writeSimple(out, 404, "text/plain", "not found".getBytes(StandardCharsets.UTF_8));
                return;
            }

            if (readOnly) {
                String page = PAGE_ROUTES.get(req.path);
                if (page != null) {
                    if (serveAsset(page, req, out)) return;
                    writeSimple(out, 404, "text/plain", "not found".getBytes(StandardCharsets.UTF_8));
                    return;
                }
            }

            if (readOnly && ("/appicon".equals(req.path) || "/favicon.ico".equals(req.path))) {
                if (serveAsset("appicon.png", req, out)) return;
                writeSimple(out, 404, "text/plain", "not found".getBytes(StandardCharsets.UTF_8));
                return;
            }

            // Data, exports, login form POST and every other endpoint: live server.
            proxy(req, out);
        } catch (Exception e) {
            Log.w(TAG, "connection failed", e);
        }
    }

    /** Translate /api/login (JSON) → /login (form POST) on the live server,
     *  then relay the session cookie back as a JSON response. */
    private void handleApiLogin(Request req, OutputStream out) {
        HttpURLConnection conn = null;
        try {
            // Parse the JSON body the local page sent.
            String body = req.body != null ? new String(req.body, StandardCharsets.UTF_8) : "{}";
            JSONObject json = new JSONObject(body);
            String username = json.optString("username", "");
            String password = json.optString("password", "");
            String formData = "username=" + URLEncoder.encode(username, "UTF-8")
                    + "&password=" + URLEncoder.encode(password, "UTF-8");

            conn = (HttpURLConnection) new URL(UPSTREAM + "/login").openConnection();
            conn.setConnectTimeout(12000);
            conn.setReadTimeout(15000);
            conn.setInstanceFollowRedirects(false);
            conn.setRequestMethod("POST");
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
            conn.setRequestProperty("User-Agent", "HubAmpTemp-App");
            String cookies = CookieManager.getInstance().getCookie(UPSTREAM);
            if (cookies != null && !cookies.isEmpty()) {
                conn.setRequestProperty("Cookie", cookies);
            }
            try (OutputStream os = conn.getOutputStream()) {
                os.write(formData.getBytes(StandardCharsets.UTF_8));
            }

            int code = conn.getResponseCode();
            String setCookie = null;
            for (Map.Entry<String, List<String>> h : conn.getHeaderFields().entrySet()) {
                if (h.getKey() != null && h.getKey().equalsIgnoreCase("set-cookie")) {
                    for (String v : h.getValue()) setCookie = v;
                }
            }

            if (code == 302 && setCookie != null) {
                // Success: store the session cookie and tell the page.
                CookieManager cm = CookieManager.getInstance();
                cm.setCookie("http://127.0.0.1", setCookie);
                cm.flush();
                writeSimple(out, 200, "application/json; charset=utf-8",
                        ("{\"ok\":true,\"username\":" + JSONObject.quote(username) + "}")
                                .getBytes(StandardCharsets.UTF_8));
            } else if (code == 302) {
                // Redirect but no cookie — treat as failure.
                writeSimple(out, 401, "application/json; charset=utf-8",
                        "{\"error\":\"Invalid username or password.\"}".getBytes(StandardCharsets.UTF_8));
            } else {
                // 200 = login page again (bad credentials) or server error.
                writeSimple(out, 401, "application/json; charset=utf-8",
                        "{\"error\":\"Invalid username or password.\"}".getBytes(StandardCharsets.UTF_8));
            }
        } catch (Exception e) {
            try {
                writeSimple(out, 503, "application/json; charset=utf-8",
                        "{\"error\":\"server unreachable\"}".getBytes(StandardCharsets.UTF_8));
            } catch (IOException ignored) {
                // client gone
            }
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    /** /api/page?route=X → fetch upstream route X and return the rendered HTML. */
    private void handleApiPage(Request req, OutputStream out) throws IOException {
        String route = null;
        if (req.query != null) {
            for (String pair : req.query.split("&")) {
                int i = pair.indexOf('=');
                if (i > 0 && "route".equals(pair.substring(0, i))) {
                    try {
                        route = URLDecoder.decode(pair.substring(i + 1).replace("+", "%2B"), "UTF-8");
                    } catch (Exception ignored) {
                        route = pair.substring(i + 1);
                    }
                }
            }
        }
        if (route == null || !route.startsWith("/") || route.startsWith("//")) {
            writeSimple(out, 400, "text/plain", "bad route".getBytes(StandardCharsets.UTF_8));
            return;
        }
        // Split the route into path and query so drill-down URLs work:
        // route "/?unit_id=1&department_id=2" → path "/" + query "unit_id=1&department_id=2".
        String livePath = route;
        String liveQuery = "";
        int qi = route.indexOf('?');
        if (qi >= 0) {
            livePath = route.substring(0, qi);
            liveQuery = route.substring(qi + 1);
        }
        // Build a proxy request for the real route.
        Request live = new Request();
        live.method = "GET";
        live.path = livePath;
        live.query = liveQuery;
        live.headers.putAll(req.headers);
        proxy(live, out);
    }

    // ---------------------------------------------------------------- static assets

    private static boolean isDetailPath(String path) {
        if (path == null) return false;
        String[] p = path.split("/");
        if (p.length < 3 || !p[2].matches("\\d+")) return false;
        switch (p[1]) {
            case "units":
            case "departments":
            case "machines":
            case "devices":
            case "readings":
            case "technicians":
            case "templates":
            case "users":
                return true;
            default:
                return false;
        }
    }

    private boolean serveAsset(String assetPath, Request req, OutputStream out) throws IOException {
        if (assetPath.contains("..")) return false;
        AssetManager assets = context.getAssets();
        InputStream in;
        try {
            in = assets.open(assetPath);
        } catch (IOException e) {
            return false;
        }
        try (InputStream body = in) {
            byte[] bytes = readAll(body);
            String type = contentType(assetPath);
            String cache = assetPath.endsWith(".html") ? "no-store" : "max-age=86400";
            writeHead(out, 200, type, bytes.length, cache);
            if (!"HEAD".equals(req.method)) out.write(bytes);
            out.flush();
        }
        return true;
    }

    private static String contentType(String path) {
        String p = path.toLowerCase(Locale.US);
        if (p.endsWith(".html")) return "text/html; charset=utf-8";
        if (p.endsWith(".css")) return "text/css; charset=utf-8";
        if (p.endsWith(".js")) return "application/javascript; charset=utf-8";
        if (p.endsWith(".json")) return "application/json; charset=utf-8";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".jpg") || p.endsWith(".jpeg")) return "image/jpeg";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".ico")) return "image/x-icon";
        if (p.endsWith(".woff2")) return "font/woff2";
        if (p.endsWith(".woff")) return "font/woff";
        if (p.endsWith(".ttf")) return "font/ttf";
        return "application/octet-stream";
    }

    // ---------------------------------------------------------------- proxy

    private void proxy(Request req, OutputStream out) {
        HttpURLConnection conn = null;
        try {
            String url = UPSTREAM + req.path + (req.query != null && !req.query.isEmpty()
                    ? "?" + req.query : "");
            conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(30000);
            conn.setInstanceFollowRedirects(false);
            conn.setRequestMethod(req.method);

            for (Map.Entry<String, List<String>> header : req.headers.entrySet()) {
                String name = header.getKey();
                String lower = name.toLowerCase(Locale.US);
                if (isSkippedRequestHeader(lower)) continue;
                String value = String.join(
                        "cookie".equals(lower) ? "; " : ", ", header.getValue());
                if ("origin".equals(lower)) {
                    value = UPSTREAM;
                } else if ("referer".equals(lower) && value.startsWith("http")) {
                    int slash = value.indexOf('/', value.indexOf("//") + 2);
                    value = UPSTREAM + (slash >= 0 ? value.substring(slash) : "/");
                }
                conn.setRequestProperty(name, value);
            }

            if (req.body != null && req.body.length > 0) {
                conn.setDoOutput(true);
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(req.body);
                }
            }

            int code;
            try {
                code = conn.getResponseCode();
            } catch (IOException e) {
                // Server band / internet nahi: pages render rehte hain, sirf data nahi aata.
                writeSimple(out, 503, "application/json; charset=utf-8",
                        "{\"error\":\"server unreachable\"}".getBytes(StandardCharsets.UTF_8));
                return;
            }

            StringBuilder head = new StringBuilder();
            head.append("HTTP/1.1 ").append(code).append(' ').append(reason(code)).append("\r\n");
            for (Map.Entry<String, List<String>> header : conn.getHeaderFields().entrySet()) {
                String name = header.getKey();
                if (name == null) continue;
                String lower = name.toLowerCase(Locale.US);
                if (isSkippedResponseHeader(lower)) continue;
                for (String value : header.getValue()) {
                    if ("set-cookie".equals(lower)) {
                        value = sanitizeCookie(value);
                    } else if ("location".equals(lower)) {
                        value = rewriteLocation(value);
                    }
                    head.append(name).append(": ").append(value).append("\r\n");
                }
            }
            head.append("Connection: close\r\n\r\n");
            out.write(head.toString().getBytes(StandardCharsets.ISO_8859_1));

            InputStream body = code >= 400 ? conn.getErrorStream() : conn.getInputStream();
            if (body != null && !"HEAD".equals(req.method)) {
                try (InputStream in = body) {
                    copy(in, out);
                }
            }
            out.flush();
        } catch (Exception e) {
            try {
                writeSimple(out, 503, "application/json; charset=utf-8",
                        "{\"error\":\"server unreachable\"}".getBytes(StandardCharsets.UTF_8));
            } catch (IOException ignored) {
                // client already gone
            }
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static boolean isSkippedRequestHeader(String lower) {
        switch (lower) {
            case "host":
            case "connection":
            case "keep-alive":
            case "proxy-connection":
            case "content-length":
            case "transfer-encoding":
            case "accept-encoding":
            case "upgrade":
            case "te":
            case "trailer":
                return true;
            default:
                return false;
        }
    }

    private static boolean isSkippedResponseHeader(String lower) {
        switch (lower) {
            case "connection":
            case "keep-alive":
            case "transfer-encoding":
            case "content-length":
            case "content-encoding":
                return true;
            default:
                return false;
        }
    }

    /** The page runs on http://127.0.0.1, so Secure / foreign Domain / SameSite=None
     *  cookies would be dropped by the WebView. Keep the session cookie usable. */
    private static String sanitizeCookie(String cookie) {
        if (cookie == null) return "";
        String[] parts = cookie.split(";");
        StringBuilder out = new StringBuilder(parts[0]);
        for (int i = 1; i < parts.length; i++) {
            String p = parts[i].trim();
            String lower = p.toLowerCase(Locale.US);
            if (lower.startsWith("secure")) continue;
            if (lower.startsWith("domain=")) continue;
            if (lower.startsWith("samesite=none")) p = "SameSite=Lax";
            out.append("; ").append(p);
        }
        return out.toString();
    }

    private static String rewriteLocation(String location) {
        if (location == null) return "";
        if (location.startsWith(UPSTREAM)) {
            String rest = location.substring(UPSTREAM.length());
            return rest.isEmpty() ? "/" : rest;
        }
        return location;
    }

    // ---------------------------------------------------------------- http helpers

    private static final class Request {
        String method = "GET";
        String path = "/";
        String query = "";
        final Map<String, List<String>> headers = new LinkedHashMap<>();
        byte[] body;
    }

    private static Request readRequest(InputStream in) throws IOException {
        String line = readLine(in);
        if (line == null || line.isEmpty()) return null;
        String[] parts = line.split(" ");
        if (parts.length < 2) return null;

        Request req = new Request();
        req.method = parts[0].toUpperCase(Locale.US);
        String target = parts[1];
        if (target.startsWith("http://") || target.startsWith("https://")) {
            URL u = new URL(target);
            target = u.getFile();
        }
        int q = target.indexOf('?');
        String rawPath = q >= 0 ? target.substring(0, q) : target;
        req.query = q >= 0 ? target.substring(q + 1) : "";
        req.path = decodePath(rawPath);

        while ((line = readLine(in)) != null && !line.isEmpty()) {
            int colon = line.indexOf(':');
            if (colon <= 0) continue;
            String name = line.substring(0, colon).trim();
            String value = line.substring(colon + 1).trim();
            List<String> values = req.headers.get(name);
            if (values == null) {
                values = new ArrayList<>();
                req.headers.put(name, values);
            }
            values.add(value);
        }

        String transferEncoding = firstHeader(req.headers, "transfer-encoding");
        String contentLength = firstHeader(req.headers, "content-length");
        if (transferEncoding != null && transferEncoding.toLowerCase(Locale.US).contains("chunked")) {
            req.body = readChunked(in);
        } else if (contentLength != null) {
            try {
                int length = Integer.parseInt(contentLength.trim());
                if (length > 0) req.body = readExactly(in, length);
            } catch (NumberFormatException ignored) {
                // no body
            }
        }
        return req;
    }

    private static String firstHeader(Map<String, List<String>> headers, String name) {
        for (Map.Entry<String, List<String>> e : headers.entrySet()) {
            if (e.getKey().equalsIgnoreCase(name) && !e.getValue().isEmpty()) {
                return e.getValue().get(0);
            }
        }
        return null;
    }

    private static String decodePath(String raw) {
        try {
            return URLDecoder.decode(raw.replace("+", "%2B"), "UTF-8");
        } catch (Exception e) {
            return raw;
        }
    }

    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        int b;
        while ((b = in.read()) != -1) {
            if (b == '\n') break;
            if (b != '\r') buf.write(b);
        }
        if (b == -1 && buf.size() == 0) return null;
        return new String(buf.toByteArray(), StandardCharsets.ISO_8859_1);
    }

    private static byte[] readExactly(InputStream in, int length) throws IOException {
        byte[] data = new byte[length];
        int off = 0;
        while (off < length) {
            int n = in.read(data, off, length - off);
            if (n == -1) break;
            off += n;
        }
        return data;
    }

    private static byte[] readChunked(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        while (true) {
            String line = readLine(in);
            if (line == null) break;
            int semi = line.indexOf(';');
            String hex = (semi >= 0 ? line.substring(0, semi) : line).trim();
            if (hex.isEmpty()) continue;
            int size;
            try {
                size = Integer.parseInt(hex, 16);
            } catch (NumberFormatException e) {
                break;
            }
            if (size == 0) {
                readLine(in); // trailing CRLF
                break;
            }
            out.write(readExactly(in, size));
            readLine(in); // CRLF after chunk
        }
        return out.toByteArray();
    }

    private static byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        copy(in, out);
        return out.toByteArray();
    }

    private static void copy(InputStream in, OutputStream out) throws IOException {
        byte[] buf = new byte[16 * 1024];
        int n;
        while ((n = in.read(buf)) != -1) {
            out.write(buf, 0, n);
        }
    }

    private static void writeHead(OutputStream out, int code, String type, int length,
                                  String cacheControl) throws IOException {
        String head = "HTTP/1.1 " + code + " " + reason(code) + "\r\n"
                + "Content-Type: " + type + "\r\n"
                + "Content-Length: " + length + "\r\n"
                + "Cache-Control: " + cacheControl + "\r\n"
                + "Connection: close\r\n\r\n";
        out.write(head.getBytes(StandardCharsets.ISO_8859_1));
    }

    private static void writeSimple(OutputStream out, int code, String type, byte[] body)
            throws IOException {
        writeHead(out, code, type, body.length, "no-store");
        out.write(body);
        out.flush();
    }

    private static String reason(int code) {
        switch (code) {
            case 200: return "OK";
            case 201: return "Created";
            case 204: return "No Content";
            case 301: return "Moved Permanently";
            case 302: return "Found";
            case 304: return "Not Modified";
            case 400: return "Bad Request";
            case 401: return "Unauthorized";
            case 403: return "Forbidden";
            case 404: return "Not Found";
            case 405: return "Method Not Allowed";
            case 409: return "Conflict";
            case 422: return "Unprocessable Entity";
            case 500: return "Internal Server Error";
            case 502: return "Bad Gateway";
            case 503: return "Service Unavailable";
            default: return "Response";
        }
    }
}
