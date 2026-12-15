package com.hubamptemp.app;

import android.content.Context;
import android.content.res.AssetManager;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.util.Log;
import android.widget.Toast;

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
        String[] indexRoutes = {"/", "/index.html", "/dashboard"};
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
        PAGE_ROUTES.put("/users", "users.html");
        PAGE_ROUTES.put("/users/add", "user_form.html");
        PAGE_ROUTES.put("/settings", "settings.html");
        PAGE_ROUTES.put("/reports", "reports.html");
        PAGE_ROUTES.put("/technicians", "technicians.html");
        PAGE_ROUTES.put("/technicians/add", "technician_form.html");
        PAGE_ROUTES.put("/templates", "templates_list.html");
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

            // Bundled static files and local pages are for GET/HEAD only.
            // POST/PUT/DELETE must always reach the live server (login form, saves, exports).
            if (readOnly && isStaticPath(req.path)) {
                String asset = req.path.substring(1);
                if (serveAsset(asset, req, out)) return;
                writeSimple(out, 404, "text/plain", "not found".getBytes(StandardCharsets.UTF_8));
                return;
            }
            if (readOnly && ("/appicon".equals(req.path) || "/favicon.ico".equals(req.path))) {
                if (serveAsset("appicon.png", req, out)) return;
                writeSimple(out, 404, "text/plain", "not found".getBytes(StandardCharsets.UTF_8));
                return;
            }

            // The shell fetches live page data from the server through /__page.
            if (readOnly && req.path.startsWith("/__page")) {
                Request live = new Request();
                live.method = req.method;
                String real = req.path.substring("/__page".length());
                live.path = real.isEmpty() ? "/" : real;
                live.query = req.query;
                live.headers.putAll(req.headers);
                live.body = req.body;
                proxy(live, out);
                return;
            }

            // Only a tiny local shell is bundled. Every app page renders that shell,
            // then fills itself with live data fetched from the server.
            if (readOnly && isPagePath(req.path)) {
                if (serveAsset("shell.html", req, out)) return;
                writeSimple(out, 404, "text/plain", "not found".getBytes(StandardCharsets.UTF_8));
                return;
            }

            // Data, exports, login POST and every other write endpoint: live server.
            proxy(req, out);
        } catch (Exception e) {
            Log.w(TAG, "connection failed", e);
        }
    }

    // ---------------------------------------------------------------- static assets
    /** Any HTML page path gets the local shell; data/API/export paths are proxied. */
    private static boolean isPagePath(String path) {
        if (path == null || path.isEmpty()) return false;
        String p = path.toLowerCase(Locale.US);
        if (p.startsWith("/api/") || p.startsWith("/__page")
                || p.startsWith("/static/") || p.startsWith("/css/")
                || p.startsWith("/js/") || p.startsWith("/fonts/") || p.startsWith("/img/")) {
            return false;
        }
        if (p.contains("export") || p.contains("download") || p.contains("xlsx")
                || p.contains("csv") || p.contains("generate")) return false;
        String last = p.substring(p.lastIndexOf('/') + 1);
        return !last.contains(".");
    }

    /** Resolve /?unit_id=...&department_id=...&machine_id=... to a bundled page. */
    private static String drillPage(String query) {
        if (query == null || query.isEmpty()) return null;
        String unit = null, dept = null, machine = null;
        for (String pair : query.split("&")) {
            int i = pair.indexOf('=');
            if (i <= 0) continue;
            String key = pair.substring(0, i);
            String value = pair.substring(i + 1);
            if ("unit_id".equals(key)) unit = value;
            else if ("department_id".equals(key)) dept = value;
            else if ("machine_id".equals(key)) machine = value;
        }
        if (machine != null && machine.matches("\\d+")) return "m" + machine + ".html";
        if (dept != null && dept.matches("\\d+")) return "d" + dept + ".html";
        if (unit != null && unit.matches("\\d+")) return "u" + unit + ".html";
        return null;
    }

    /** Resolve /units/12, /departments/3/edit, /machines/7 etc. to bundled pages. */
    private static String detailPage(String path) {
        if (path == null) return null;
        String[] p = path.split("/");
        if (p.length < 3) return null;
        String resource = p[1];
        if (!p[2].matches("\\d+")) return null;
        String id = p[2];
        boolean edit = p.length >= 4 && "edit".equals(p[3]);
        switch (resource) {
            case "units": return edit ? "unit_edit_" + id + ".html" : "unit_" + id + ".html";
            case "departments": return edit ? "department_edit_" + id + ".html"
                    : "department_" + id + ".html";
            case "machines": return edit ? "machine_edit_" + id + ".html"
                    : "machine_" + id + ".html";
            case "readings": return edit ? "reading_edit_" + id + ".html" : null;
            case "technicians": return edit ? "technician_edit_" + id + ".html" : null;
            case "templates": return edit ? "template_edit_" + id + ".html" : null;
            case "users": return edit ? "user_edit_" + id + ".html" : null;
            default: return null;
        }
    }

    private static boolean isStaticPath(String path) {
        String p = path.toLowerCase(Locale.US);
        return p.startsWith("/css/") || p.startsWith("/js/") || p.startsWith("/img/")
                || p.startsWith("/fonts/") || p.startsWith("/static/")
                || p.endsWith(".css") || p.endsWith(".js") || p.endsWith(".svg")
                || p.endsWith(".png") || p.endsWith(".ico") || p.endsWith(".woff2")
                || p.endsWith(".woff") || p.endsWith(".woff2?v=20261206g");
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
                if ("POST".equals(req.method) && "/login".equals(req.path)) {
                    final int shown = code;
                    new Handler(Looper.getMainLooper()).post(() ->
                            Toast.makeText(context, "Sign-in response: HTTP " + shown,
                                    Toast.LENGTH_LONG).show());
                }
            } catch (IOException e) {
                // Server band / internet nahi: pages render rehte hain, sirf data nahi aata.
                if ("POST".equals(req.method) && "/login".equals(req.path)) {
                    new Handler(Looper.getMainLooper()).post(() ->
                            Toast.makeText(context, "Sign-in failed: server unreachable",
                                    Toast.LENGTH_LONG).show());
                }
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
