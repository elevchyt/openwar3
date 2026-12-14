package dev.elevchyt.openwar3;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.net.LocalSocket;
import android.net.LocalSocketAddress;
import android.os.Build;
import android.os.Process;
import android.util.Base64;
import android.util.Log;
import android.webkit.WebView;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * A PROFILING build's CPU profiler (OW3_PERF_CONSOLE, docs/android.md "Performance"): a phone
 * has no DevTools attached, so the app is its own. `am broadcast -a <package>.PROFILE --ei secs N`
 * connects to this process's WebView DevTools socket, runs the V8 sampling profiler for N
 * seconds and writes the `.cpuprofile` to the app's external files folder
 * (Android/data/<package>/files/profile.cpuprofile). Never in a release build.
 */
final class PerfProfiler {
    private PerfProfiler() {}

    static void install(Context ctx, WebView web) {
        if (!BuildConfig.OW3_PROFILER) return;
        WebView.setWebContentsDebuggingEnabled(true);
        IntentFilter filter = new IntentFilter(ctx.getPackageName() + ".PROFILE");
        BroadcastReceiver r = new BroadcastReceiver() {
            @Override
            public void onReceive(Context c, Intent intent) {
                if ("set".equals(intent.getStringExtra("mode"))) {
                    // Named measurement switches for A/B runs, no code from outside:
                    // `--es mode set --es key <glcache|mobileperf> --ez on <true|false>`.
                    String k = intent.getStringExtra("key");
                    boolean on = intent.getBooleanExtra("on", true);
                    String js = "glcache".equals(k) ? "globalThis.ow3GlCache&&ow3GlCache(" + on + "),'glcache " + on + "'"
                        : "mobileperf".equals(k) ? "(globalThis.ow3MobilePerf=" + on + "),'mobileperf " + on + "'"
                        // Experiment flags the page reads (render/mobilePerf.ts `perfFlag`): a name, no code.
                        : k != null && k.matches("[a-z]{1,20}") ? "((globalThis.ow3Flags=globalThis.ow3Flags||{})." + k + "=" + on + "),'" + k + " " + on + "'"
                        : null;
                    if (js != null) web.post(() -> web.evaluateJavascript(js, (v) -> Log.i("OW3prof", "set: " + v)));
                    return;
                }
                int secs = intent.getIntExtra("secs", 10);
                boolean trace = "trace".equals(intent.getStringExtra("mode"));
                File out = new File(c.getExternalFilesDir(null), trace ? "trace.json" : "profile.cpuprofile");
                String cats = intent.getStringExtra("cats"); // `--es cats a,b,c`: the trace's categories
                new Thread(() -> run(secs, out, trace, cats), "perf-profiler").start();
            }
        };
        if (Build.VERSION.SDK_INT >= 33) ctx.registerReceiver(r, filter, Context.RECEIVER_EXPORTED);
        else ctx.registerReceiver(r, filter);
    }

    private static void run(int secs, File out, boolean trace, String cats) {
        String sock = "webview_devtools_remote_" + Process.myPid();
        try {
            // The page's target: GET /json over the same socket.
            String list;
            try (LocalSocket s = connect(sock)) {
                s.getOutputStream().write("GET /json HTTP/1.1\r\nHost: localhost\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
                list = readHttpBody(s.getInputStream());
            }
            JSONArray targets = new JSONArray(list);
            String wsUrl = null;
            for (int i = 0; i < targets.length(); i++) {
                JSONObject t = targets.getJSONObject(i);
                if ("page".equals(t.optString("type"))) wsUrl = t.getString("webSocketDebuggerUrl");
            }
            if (wsUrl == null) throw new IllegalStateException("no page target in " + list);
            String path = wsUrl.substring(wsUrl.indexOf('/', "ws://".length()));
            try (LocalSocket s = connect(sock)) {
                InputStream in = s.getInputStream();
                OutputStream os = s.getOutputStream();
                byte[] key = new byte[16];
                new SecureRandom().nextBytes(key);
                os.write(("GET " + path + " HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: "
                    + Base64.encodeToString(key, Base64.NO_WRAP) + "\r\nSec-WebSocket-Version: 13\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
                readHeaders(in);
                if (trace) {
                    // A timeline trace instead (`--es mode trace`): every main-thread task, native
                    // ones included — style, layout, paint, GC — as a Chrome trace file.
                    String categories = cats != null ? cats : "devtools.timeline,blink,cc,gpu,v8,disabled-by-default-devtools.timeline";
                    send(os, "{\"id\":1,\"method\":\"Tracing.start\",\"params\":{\"categories\":\"" + categories + "\",\"transferMode\":\"ReportEvents\"}}");
                    Thread.sleep(secs * 1000L);
                    send(os, "{\"id\":2,\"method\":\"Tracing.end\"}");
                    try (FileOutputStream f = new FileOutputStream(out)) {
                        f.write("[".getBytes(StandardCharsets.UTF_8));
                        boolean first = true;
                        while (true) {
                            String msg = recv(in);
                            if (msg == null) throw new IllegalStateException("socket closed");
                            if (msg.contains("\"Tracing.tracingComplete\"")) break;
                            if (!msg.contains("\"Tracing.dataCollected\"")) continue;
                            JSONArray v = new JSONObject(msg).getJSONObject("params").getJSONArray("value");
                            for (int i = 0; i < v.length(); i++) {
                                if (!first) f.write(",\n".getBytes(StandardCharsets.UTF_8));
                                first = false;
                                f.write(v.getJSONObject(i).toString().getBytes(StandardCharsets.UTF_8));
                            }
                        }
                        f.write("]".getBytes(StandardCharsets.UTF_8));
                    }
                    Log.i("OW3prof", "trace written to " + out);
                    return;
                }
                send(os, "{\"id\":1,\"method\":\"Profiler.enable\"}");
                send(os, "{\"id\":2,\"method\":\"Profiler.setSamplingInterval\",\"params\":{\"interval\":500}}");
                send(os, "{\"id\":3,\"method\":\"Profiler.start\"}");
                Thread.sleep(secs * 1000L);
                send(os, "{\"id\":4,\"method\":\"Profiler.stop\"}");
                while (true) {
                    String msg = recv(in);
                    if (msg == null) throw new IllegalStateException("socket closed");
                    if (msg.startsWith("{\"id\":4,")) {
                        JSONObject profile = new JSONObject(msg).getJSONObject("result").getJSONObject("profile");
                        try (FileOutputStream f = new FileOutputStream(out)) {
                            f.write(profile.toString().getBytes(StandardCharsets.UTF_8));
                        }
                        Log.i("OW3prof", "profile written to " + out);
                        return;
                    }
                }
            }
        } catch (Exception e) {
            Log.w("OW3prof", "profile failed: " + e);
        }
    }

    private static LocalSocket connect(String name) throws Exception {
        LocalSocket s = new LocalSocket();
        s.connect(new LocalSocketAddress(name, LocalSocketAddress.Namespace.ABSTRACT));
        return s;
    }

    private static String readLine(InputStream in) throws Exception {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        int c;
        while ((c = in.read()) != -1 && c != '\n') if (c != '\r') b.write(c);
        return b.toString("US-ASCII");
    }

    private static int readHeaders(InputStream in) throws Exception {
        int len = -1;
        String line;
        while (!(line = readLine(in)).isEmpty()) {
            String l = line.toLowerCase();
            if (l.startsWith("content-length:")) len = Integer.parseInt(l.substring(15).trim());
        }
        return len;
    }

    private static String readHttpBody(InputStream in) throws Exception {
        int len = readHeaders(in);
        byte[] b = new byte[len];
        int off = 0;
        while (off < len) {
            int n = in.read(b, off, len - off);
            if (n < 0) break;
            off += n;
        }
        return new String(b, 0, off, StandardCharsets.UTF_8);
    }

    /** One masked text frame. */
    private static void send(OutputStream os, String text) throws Exception {
        byte[] p = text.getBytes(StandardCharsets.UTF_8);
        ByteArrayOutputStream f = new ByteArrayOutputStream();
        f.write(0x81);
        if (p.length < 126) f.write(0x80 | p.length);
        else if (p.length < 65536) {
            f.write(0x80 | 126);
            f.write(p.length >> 8);
            f.write(p.length & 0xff);
        } else {
            f.write(0x80 | 127);
            for (int i = 7; i >= 0; i--) f.write((int) ((long) p.length >> (8 * i)) & 0xff);
        }
        byte[] mask = new byte[4];
        new SecureRandom().nextBytes(mask);
        f.write(mask);
        for (int i = 0; i < p.length; i++) f.write(p[i] ^ mask[i & 3]);
        os.write(f.toByteArray());
        os.flush();
    }

    /** One whole message (continuation frames joined); null at the end of the stream. */
    private static String recv(InputStream in) throws Exception {
        ByteArrayOutputStream msg = new ByteArrayOutputStream();
        while (true) {
            int b0 = in.read();
            if (b0 < 0) return null;
            int b1 = in.read();
            long len = b1 & 0x7f;
            if (len == 126) len = ((long) in.read() << 8) | in.read();
            else if (len == 127) {
                len = 0;
                for (int i = 0; i < 8; i++) len = (len << 8) | in.read();
            }
            byte[] mask = (b1 & 0x80) != 0 ? new byte[] { (byte) in.read(), (byte) in.read(), (byte) in.read(), (byte) in.read() } : null;
            byte[] p = new byte[(int) len];
            int off = 0;
            while (off < len) {
                int n = in.read(p, off, (int) len - off);
                if (n < 0) return null;
                off += n;
            }
            if (mask != null) for (int i = 0; i < p.length; i++) p[i] ^= mask[i & 3];
            int op = b0 & 0x0f;
            if (op == 0x8) return null;
            if (op == 0x1 || op == 0x0) msg.write(p);
            if ((b0 & 0x80) != 0 && (op == 0x1 || op == 0x0)) return msg.toString("UTF-8");
        }
    }
}
