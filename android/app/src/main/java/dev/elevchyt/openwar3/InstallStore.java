package dev.elevchyt.openwar3;

import android.content.ContentResolver;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.UriPermission;
import android.database.Cursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.DocumentsContract;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import java.io.ByteArrayInputStream;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The player's Warcraft III folder, as the Android app reads it (docs/android.md).
 *
 * The desktop app reads the install off disk and answers `ow3-install://` (electron/install.mjs).
 * Android gives an app no path to someone else's folder without a storage permission, and the
 * one way in that needs none is the Storage Access Framework: the player picks the folder in the
 * system's own picker, the app is granted that TREE (persistably — it survives a restart), and
 * every read goes through the content resolver by document id. So this is install.mjs again on
 * SAF: the same manifest, the same two routes, the same `Range` reads, served at
 * `https://localhost/_ow3install/…` (OW3WebViewClient), because a WebView will not fetch a
 * scheme it does not know.
 *
 * Paths speak WC3's `\` separator, matched case-insensitively, exactly as the manifest names them.
 */
final class InstallStore {
    /** The path the page asks under (src/platform/android.ts INSTALL_BASE). */
    static final String PREFIX = "/_ow3install";

    private static final String PREFS = "openwar3";
    private static final String KEY_TREE = "installTree";

    /** MUST agree with electron/install.mjs REQUIRED_VERSION and NORMALIZED_STORES. */
    private static final List<String> PLAYABLE_STORES = Arrays.asList("1.30.4", "1.30.1", "1.31.1");

    private static final Pattern MPQ = Pattern.compile("(?i).*\\.mpq$");
    private static final Pattern MAP = Pattern.compile("(?i).*\\.(w3m|w3x)$");
    private static final Pattern CAMPAIGN = Pattern.compile("(?i).*\\.w3n$");
    private static final Pattern IDX = Pattern.compile("(?i)^[0-9a-f]{10}\\.idx$");
    private static final Pattern DATA_FILE = Pattern.compile("(?i)^data\\.(\\d{3})$");
    private static final Pattern CONFIG_HASH = Pattern.compile("(?i)^[0-9a-f]{32}$");
    private static final Pattern RANGE = Pattern.compile("^bytes=(\\d+)-(\\d*)$");

    private static InstallStore instance;

    static synchronized InstallStore get(Context context) {
        if (instance == null) instance = new InstallStore(context.getApplicationContext());
        return instance;
    }

    /** One entry of the folder. */
    static final class Node {
        final String docId;
        final String name;
        final String rel;
        final boolean dir;
        final long size;

        Node(String docId, String name, String rel, boolean dir, long size) {
            this.docId = docId;
            this.name = name;
            this.rel = rel;
            this.dir = dir;
            this.size = size;
        }
    }

    private final Context context;
    private final ContentResolver resolver;
    private Uri tree;
    /** Lower-cased relative path → node, filled as the folder is walked or asked about. */
    private final Map<String, Node> index = new HashMap<>();
    /** Open descriptors of the files read in ranges (the CASC `data.NNN`), so a boot's thousands
     *  of slices do not each open the file again. Least recently used goes first. */
    private final LinkedHashMap<String, Open> open = new LinkedHashMap<>(16, 0.75f, true);

    private static final class Open {
        final ParcelFileDescriptor pfd;
        final FileInputStream stream;
        final FileChannel channel;

        Open(ParcelFileDescriptor pfd) {
            this.pfd = pfd;
            this.stream = new FileInputStream(pfd.getFileDescriptor());
            this.channel = stream.getChannel();
        }

        void close() {
            try {
                stream.close();
            } catch (IOException ignored) {}
            try {
                pfd.close();
            } catch (IOException ignored) {}
        }
    }

    private InstallStore(Context context) {
        this.context = context;
        this.resolver = context.getContentResolver();
        String saved = prefs().getString(KEY_TREE, null);
        this.tree = saved == null ? null : Uri.parse(saved);
    }

    private SharedPreferences prefs() {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    synchronized Uri tree() {
        return tree;
    }

    /** Remember `uri` as THE install (a folder `looksLikeInstall` already accepted). */
    synchronized void remember(Uri uri) {
        Uri previous = tree;
        tree = uri;
        index.clear();
        closeAll();
        prefs().edit().putString(KEY_TREE, uri.toString()).apply();
        // One grant held at a time: the folder the player moved away from is let go.
        if (previous != null && !previous.equals(uri)) {
            try {
                resolver.releasePersistableUriPermission(previous, android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION | android.content.Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            } catch (SecurityException ignored) {}
        }
    }

    private void closeAll() {
        for (Open o : open.values()) o.close();
        open.clear();
    }

    /** Is the grant still held? A player can revoke it in Settings, or the card can be pulled. */
    synchronized boolean granted() {
        if (tree == null) return false;
        for (UriPermission p : resolver.getPersistedUriPermissions()) {
            if (p.getUri().equals(tree) && p.isReadPermission()) return true;
        }
        return false;
    }

    /** What the picker's tree says it is, for the player: "Internal storage/Games/Warcraft III". */
    static String describe(Uri uri) {
        if (uri == null) return null;
        String id = DocumentsContract.getTreeDocumentId(uri);
        int colon = id.indexOf(':');
        if (colon < 0) return id;
        String volume = id.substring(0, colon);
        String rest = id.substring(colon + 1);
        String root = "primary".equalsIgnoreCase(volume) ? "Internal storage" : volume;
        return rest.isEmpty() ? root : root + "/" + rest;
    }

    // --- walking the tree -----------------------------------------------------------------

    private static String join(String parent, String name) {
        return parent.isEmpty() ? name : parent + "\\" + name;
    }

    private static String key(String rel) {
        return rel.replace('/', '\\').toLowerCase(Locale.ROOT);
    }

    /** The entries of a folder of `t`, or none if it cannot be read. */
    private List<Node> children(Uri t, String docId, String rel) {
        List<Node> out = new ArrayList<>();
        Uri uri = DocumentsContract.buildChildDocumentsUriUsingTree(t, docId);
        String[] cols = {
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE,
            DocumentsContract.Document.COLUMN_SIZE
        };
        try (Cursor c = resolver.query(uri, cols, null, null, null)) {
            if (c == null) return out;
            while (c.moveToNext()) {
                String name = c.getString(1);
                boolean dir = DocumentsContract.Document.MIME_TYPE_DIR.equals(c.getString(2));
                long size = c.isNull(3) ? -1 : c.getLong(3);
                Node n = new Node(c.getString(0), name, join(rel, name), dir, size);
                out.add(n);
                if (t.equals(tree)) index.put(key(n.rel), n);
            }
        } catch (RuntimeException e) {
            // A folder we may not enter is a folder missing from the list, never a failed mount
            // (electron/install.mjs `readdirOrNone`).
        }
        return out;
    }

    private static Node find(List<Node> list, String name) {
        for (Node n : list) if (n.name.equalsIgnoreCase(name)) return n;
        return null;
    }

    /** The node at an install-relative path, walking down to it if it has not been seen yet. */
    private synchronized Node resolve(String rel) {
        if (tree == null || rel == null) return null;
        Node hit = index.get(key(rel));
        if (hit != null) return hit;
        String docId = DocumentsContract.getTreeDocumentId(tree);
        String at = "";
        Node node = null;
        for (String part : rel.split("[\\\\/]+")) {
            if (part.isEmpty() || part.equals(".")) continue;
            if (part.equals("..")) return null;
            Node cached = index.get(key(join(at, part)));
            node = cached != null ? cached : find(children(tree, docId, at), part);
            if (node == null) return null;
            at = node.rel;
            docId = node.docId;
        }
        return node;
    }

    private void collectMaps(Uri t, Node dir, JSONArray into) {
        for (Node n : children(t, dir.docId, dir.rel)) {
            if (n.dir) collectMaps(t, n, into);
            else if (MAP.matcher(n.name).matches()) into.put(n.rel);
        }
    }

    private void walkCasc(Uri t, Node dir, int depth, JSONArray config, JSONArray idx, JSONObject data) throws JSONException {
        for (Node n : children(t, dir.docId, dir.rel)) {
            if (n.dir) {
                // config/ is a two-level hash fan-out, data/ and indices/ are flat — three levels
                // covers both without walking anything deeper (electron/install.mjs collectCasc).
                if (depth < 3) walkCasc(t, n, depth + 1, config, idx, data);
            } else if (IDX.matcher(n.name).matches()) idx.put(n.rel);
            else {
                Matcher m = DATA_FILE.matcher(n.name);
                if (m.matches()) data.put(String.valueOf(Integer.parseInt(m.group(1))), n.rel);
                else if (CONFIG_HASH.matcher(n.name).matches()) config.put(n.rel);
            }
        }
    }

    /** Everything in the folder that an install is made of (electron/install.mjs enumerateInstall). */
    synchronized JSONObject manifest() throws JSONException {
        if (tree == null) throw new IllegalStateException("No Warcraft III folder is selected.");
        String rootId = DocumentsContract.getTreeDocumentId(tree);
        List<Node> top = children(tree, rootId, "");
        JSONArray archives = new JSONArray();
        JSONArray maps = new JSONArray();
        String customKeys = null;
        for (Node n : top) {
            if (!n.dir && MPQ.matcher(n.name).matches()) archives.put(n.name);
            if (!n.dir && n.name.equalsIgnoreCase("CustomKeys.txt")) customKeys = "CustomKeys.txt";
        }
        Node mapsDir = find(top, "Maps");
        if (mapsDir != null && mapsDir.dir) collectMaps(tree, mapsDir, maps);
        Node campaigns = find(top, "Campaigns");
        if (campaigns != null && campaigns.dir) {
            for (Node n : children(tree, campaigns.docId, campaigns.rel)) {
                if (!n.dir && CAMPAIGN.matcher(n.name).matches()) maps.put("Campaigns\\" + n.name);
            }
        }
        Object casc = JSONObject.NULL;
        Node buildInfo = find(top, ".build.info");
        Node dataDir = find(top, "Data");
        if (buildInfo != null && dataDir != null && dataDir.dir) {
            JSONObject c = new JSONObject();
            JSONArray config = new JSONArray();
            JSONArray idx = new JSONArray();
            JSONObject data = new JSONObject();
            walkCasc(tree, dataDir, 0, config, idx, data);
            c.put("buildInfo", ".build.info");
            c.put("config", config);
            c.put("idx", idx);
            c.put("data", data);
            casc = c;
        }
        JSONObject out = new JSONObject();
        out.put("archives", archives);
        out.put("maps", maps);
        out.put("casc", casc);
        out.put("customKeys", customKeys == null ? JSONObject.NULL : customKeys);
        return out;
    }

    // --- is it Warcraft III? -----------------------------------------------------------------

    private String readText(Uri t, Node n) {
        Uri uri = DocumentsContract.buildDocumentUriUsingTree(t, n.docId);
        try (InputStream in = resolver.openInputStream(uri)) {
            if (in == null) return null;
            byte[] buf = new byte[64 * 1024];
            int len = 0;
            int r;
            while (len < buf.length && (r = in.read(buf, len, buf.length - len)) > 0) len += r;
            return new String(buf, 0, len, StandardCharsets.UTF_8);
        } catch (IOException | RuntimeException e) {
            return null;
        }
    }

    /** What `.build.info` says the folder is — "1.30.4.11274" — or null (install.mjs installVersion). */
    String version(Uri t) {
        if (t == null) return null;
        Node info = find(children(t, DocumentsContract.getTreeDocumentId(t), ""), ".build.info");
        String text = info == null ? null : readText(t, info);
        if (text == null) return null;
        String[] lines = text.split("\\r?\\n");
        List<String> rows = new ArrayList<>();
        for (String l : lines) if (!l.trim().isEmpty()) rows.add(l);
        if (rows.size() < 2) return null;
        String[] header = rows.get(0).split("\\|", -1);
        int active = -1;
        int ver = -1;
        for (int i = 0; i < header.length; i++) {
            String col = header[i].split("!")[0].trim();
            if (col.equals("Active")) active = i;
            if (col.equals("Version")) ver = i;
        }
        if (ver < 0) return null;
        String pick = null;
        for (int r = 1; r < rows.size(); r++) {
            String[] cells = rows.get(r).split("\\|", -1);
            String v = ver < cells.length ? cells[ver] : "";
            if (pick == null) pick = v;
            if (active >= 0 && active < cells.length && cells[active].equals("1")) {
                pick = v;
                break;
            }
        }
        return pick == null || pick.isEmpty() ? null : pick;
    }

    /** Is this folder the Warcraft III OpenWar3 plays? (install.mjs looksLikeInstall) */
    boolean looksLikeInstall(Uri t) {
        List<Node> top = children(t, DocumentsContract.getTreeDocumentId(t), "");
        if (find(top, "war3.mpq") != null && find(top, "war3x.mpq") != null) return true;
        Node data = find(top, "Data");
        if (data == null || !data.dir) return false;
        String v = version(t);
        if (v == null) return false;
        String[] parts = v.split("\\.");
        if (parts.length < 3) return false;
        return PLAYABLE_STORES.contains(parts[0] + "." + parts[1] + "." + parts[2]);
    }

    /** Is the folder Reign of Chaos alone (its archive is there)? For the refusal's wording. */
    boolean hasRocArchive(Uri t) {
        return find(children(t, DocumentsContract.getTreeDocumentId(t), ""), "war3.mpq") != null;
    }

    // --- writes (install.mjs writeCustomKeys / writeDownloadedMap) -----------------------------

    private Node folder(Node parent, String want) throws IOException {
        String parentId = parent == null ? DocumentsContract.getTreeDocumentId(tree) : parent.docId;
        String parentRel = parent == null ? "" : parent.rel;
        Node found = find(children(tree, parentId, parentRel), want);
        if (found != null && found.dir) return found;
        Uri made = DocumentsContract.createDocument(resolver, DocumentsContract.buildDocumentUriUsingTree(tree, parentId), DocumentsContract.Document.MIME_TYPE_DIR, want);
        if (made == null) throw new IOException("Could not create " + want);
        Node n = new Node(DocumentsContract.getDocumentId(made), want, join(parentRel, want), true, 0);
        index.put(key(n.rel), n);
        return n;
    }

    /** Write `bytes` as `name` in `dir` (null: the folder itself), replacing a file of that name. */
    private synchronized String write(Node dir, String name, byte[] bytes, boolean overwrite) throws IOException {
        if (tree == null) throw new IOException("No Warcraft III folder is selected.");
        String parentId = dir == null ? DocumentsContract.getTreeDocumentId(tree) : dir.docId;
        String parentRel = dir == null ? "" : dir.rel;
        List<Node> here = children(tree, parentId, parentRel);
        String written = name;
        Node existing = find(here, written);
        if (existing != null && !overwrite) {
            // A page's download of the same name never replaces the player's map: written beside
            // it as "Name (2).w3x" (install.mjs `overwrite: false`).
            int dot = name.lastIndexOf('.');
            String stem = dot > 0 ? name.substring(0, dot) : name;
            String ext = dot > 0 ? name.substring(dot) : "";
            for (int n = 2; existing != null; n++) {
                if (n > 99) throw new IOException("Too many maps of that name in Maps\\Download.");
                written = stem + " (" + n + ")" + ext;
                existing = find(here, written);
            }
        }
        Uri target;
        if (existing != null) target = DocumentsContract.buildDocumentUriUsingTree(tree, existing.docId);
        else {
            // application/octet-stream, so no provider appends an extension of its own choosing.
            target = DocumentsContract.createDocument(resolver, DocumentsContract.buildDocumentUriUsingTree(tree, parentId), "application/octet-stream", written);
            if (target == null) throw new IOException("Could not create " + written);
        }
        try (OutputStream out = resolver.openOutputStream(target, "wt")) {
            if (out == null) throw new IOException("Could not write " + written);
            out.write(bytes);
        }
        index.remove(key(join(parentRel, written)));
        return written;
    }

    String writeCustomKeys(byte[] bytes) throws IOException {
        Node existing = tree == null ? null : find(children(tree, DocumentsContract.getTreeDocumentId(tree), ""), "CustomKeys.txt");
        return write(null, existing != null ? existing.name : "CustomKeys.txt", bytes, true);
    }

    String writeDownloadedMap(String name, byte[] bytes, boolean overwrite) throws IOException {
        if (name == null || !name.matches("(?i)^[^\\\\/:*?\"<>|\\x00-\\x1f]+\\.(w3m|w3x)$") || name.startsWith(".")) {
            throw new IOException("Not a map file name.");
        }
        synchronized (this) {
            Node download = folder(folder(null, "Maps"), "Download");
            return write(download, name, bytes, overwrite);
        }
    }

    // --- the map list's right-click menu (install.mjs mapOnDisk / removeMap) ---------------------

    /** The map the page named by its key on the list, or null: only a map file under `Maps`. */
    private Node mapNode(String rel) {
        if (rel == null || !rel.matches("(?i)^maps[\\\\/].*") || !MAP.matcher(rel).matches()) return null;
        index.remove(key(rel)); // ask the folder, not the index: the file may have gone meanwhile
        Node n = resolve(rel);
        return n == null || n.dir ? null : n;
    }

    /** The folder a map is in, as a document the system's Files app can open, or null. */
    synchronized Uri mapFolder(String rel) {
        Node map = mapNode(rel);
        if (map == null) return null;
        Node dir = resolve(rel.substring(0, Math.max(rel.lastIndexOf('\\'), rel.lastIndexOf('/'))));
        // The plain document, not the one inside our tree: the Files app opens it by its own right,
        // and it is the plain one it knows how to walk to.
        return dir == null ? null : DocumentsContract.buildDocumentUri(tree.getAuthority(), dir.docId);
    }

    /** Delete a map. One already gone is simply gone. There is no trash behind a SAF folder. */
    synchronized void deleteMap(String rel) throws IOException {
        Node map = mapNode(rel);
        if (map == null) return;
        Open held = open.remove(map.docId);
        if (held != null) held.close();
        if (!DocumentsContract.deleteDocument(resolver, DocumentsContract.buildDocumentUriUsingTree(tree, map.docId))) {
            throw new IOException("Android could not delete " + map.name + ".");
        }
        index.remove(key(map.rel));
    }

    // --- serving the page --------------------------------------------------------------------

    private static Map<String, String> headers() {
        Map<String, String> h = new HashMap<>();
        h.put("Cache-Control", "no-store");
        h.put("Access-Control-Allow-Origin", "*");
        return h;
    }

    private static WebResourceResponse text(int status, String reason, String body) {
        return new WebResourceResponse("text/plain", "utf-8", status, reason, headers(), new ByteArrayInputStream(body.getBytes(StandardCharsets.UTF_8)));
    }

    private static String header(WebResourceRequest req, String name) {
        for (Map.Entry<String, String> e : req.getRequestHeaders().entrySet()) {
            if (e.getKey().equalsIgnoreCase(name)) return e.getValue();
        }
        return null;
    }

    /** A descriptor to read `n` at random offsets, kept open for the next slice. */
    private synchronized Open opened(Node n) throws IOException {
        Open o = open.get(n.docId);
        if (o != null) return o;
        ParcelFileDescriptor pfd = resolver.openFileDescriptor(DocumentsContract.buildDocumentUriUsingTree(tree, n.docId), "r");
        if (pfd == null) throw new IOException("Could not open " + n.rel);
        o = new Open(pfd);
        open.put(n.docId, o);
        while (open.size() > 8) {
            Iterator<Map.Entry<String, Open>> it = open.entrySet().iterator();
            Open eldest = it.next().getValue();
            it.remove();
            eldest.close();
        }
        return o;
    }

    /**
     * One slice of `n`, STREAMED: the WebView pulls it through a few kilobytes at a time. Read
     * into one array first, a CASC mount's largest slice (117 MB on 1.30.4) plus the temporary
     * direct buffer FileChannel copies it through was past the app's 256 MB heap, and the whole
     * app died of an OutOfMemoryError mid-load. Positional reads, so the slices the WebView asks
     * for at once share the descriptor with no seek between them; and the descriptor is looked
     * up per read, so one evicted from `open` meanwhile is simply opened again.
     */
    private final class RangeStream extends InputStream {
        private static final int CHUNK = 1 << 20;
        private final Node n;
        private long pos;
        private final long end; // exclusive

        RangeStream(Node n, long start, long end) {
            this.n = n;
            this.pos = start;
            this.end = end;
        }

        @Override
        public int read(byte[] b, int off, int len) throws IOException {
            if (pos >= end) return -1;
            if (len == 0) return 0;
            ByteBuffer buf = ByteBuffer.wrap(b, off, (int) Math.min(Math.min(len, CHUNK), end - pos));
            int r;
            try {
                r = opened(n).channel.read(buf, pos);
            } catch (java.nio.channels.ClosedChannelException e) {
                r = opened(n).channel.read(buf, pos); // evicted between the lookup and the read
            }
            if (r <= 0) return -1;
            pos += r;
            return r;
        }

        @Override
        public int read() throws IOException {
            byte[] one = new byte[1];
            return read(one, 0, 1) < 0 ? -1 : one[0] & 0xff;
        }

        @Override
        public int available() {
            return (int) Math.min(Integer.MAX_VALUE, end - pos);
        }
    }

    /**
     * `length` bytes of the install file at `rel` from `start`, read at once — the page's
     * SYNCHRONOUS reads of an on-demand archive (InstallSyncReader, assets/syncRange.ts). Null when
     * the file is not there or will not read.
     */
    byte[] readRange(String rel, long start, int length) {
        try {
            Node n = resolve(rel);
            if (n == null || n.dir || start < 0 || length < 0) return null;
            byte[] out = new byte[length];
            ByteBuffer buf = ByteBuffer.wrap(out);
            long pos = start;
            while (buf.hasRemaining()) {
                int r;
                try {
                    r = opened(n).channel.read(buf, pos);
                } catch (java.nio.channels.ClosedChannelException e) {
                    r = opened(n).channel.read(buf, pos); // evicted between the lookup and the read
                }
                if (r <= 0) return null; // past the end: the page asked for bytes that are not there
                pos += r;
            }
            return out;
        } catch (IOException e) {
            return null;
        }
    }

    /** Answer one request under PREFIX: `/manifest.json`, or `/file?path=<rel>` honouring Range. */
    WebResourceResponse serve(WebResourceRequest req) {
        String path = req.getUrl().getPath();
        String route = path == null ? "" : path.substring(PREFIX.length());
        try {
            if (route.equals("/manifest.json")) {
                if (tree == null) return text(404, "Not Found", "not found");
                byte[] body = manifest().toString().getBytes(StandardCharsets.UTF_8);
                return new WebResourceResponse("application/json", "utf-8", 200, "OK", headers(), new ByteArrayInputStream(body));
            }
            if (route.equals("/file")) {
                Node n = resolve(req.getUrl().getQueryParameter("path"));
                if (n == null || n.dir) return text(404, "Not Found", "not found");
                long size = n.size >= 0 ? n.size : opened(n).pfd.getStatSize();
                Map<String, String> h = headers();
                h.put("Accept-Ranges", "bytes");
                h.put("X-OW3-Size", String.valueOf(size));
                // The slice is named in the QUERY (`&range=start-end`), never in a Range header: the
                // WebView applies a request's Range to an intercepted response AGAIN — it skips
                // `start` bytes into whatever stream it is handed — so a slice cut here was skipped
                // past its own end and every read that did not start at byte 0 failed with
                // net::ERR_FAILED (found on a Mali phone, WebView 158). This header tells the page
                // (assets/remoteInstall.ts `rangedReader`) to ask that way.
                h.put("X-OW3-Ranges", "query");
                h.put("Access-Control-Expose-Headers", "content-length, content-range, accept-ranges, x-ow3-size, x-ow3-ranges");
                if ("HEAD".equalsIgnoreCase(req.getMethod())) {
                    h.put("Content-Length", String.valueOf(size));
                    return new WebResourceResponse("application/octet-stream", null, 200, "OK", h, new ByteArrayInputStream(new byte[0]));
                }
                String q = req.getUrl().getQueryParameter("range");
                String range = q != null ? "bytes=" + q : header(req, "Range");
                Matcher m = range == null ? null : RANGE.matcher(range);
                if (m != null && m.matches()) {
                    long start = Long.parseLong(m.group(1));
                    long end = m.group(2).isEmpty() ? size - 1 : Math.min(Long.parseLong(m.group(2)), size - 1);
                    if (start > end || start >= size) {
                        h.put("Content-Range", "bytes */" + size);
                        return new WebResourceResponse("application/octet-stream", null, 416, "Range Not Satisfiable", h, new ByteArrayInputStream(new byte[0]));
                    }
                    opened(n); // fail HERE, as a 500 the page can read, if the file will not open
                    h.put("Content-Range", "bytes " + start + "-" + end + "/" + size);
                    h.put("Content-Length", String.valueOf(end - start + 1));
                    return new WebResourceResponse("application/octet-stream", null, 206, "Partial Content", h, new RangeStream(n, start, end + 1));
                }
                // The whole file: streamed, and closed when the WebView has read it.
                ParcelFileDescriptor pfd = resolver.openFileDescriptor(DocumentsContract.buildDocumentUriUsingTree(tree, n.docId), "r");
                if (pfd == null) return text(404, "Not Found", "not found");
                h.put("Content-Length", String.valueOf(size));
                return new WebResourceResponse("application/octet-stream", null, 200, "OK", h, new ParcelFileDescriptor.AutoCloseInputStream(pfd));
            }
            return text(404, "Not Found", "not found");
        } catch (Exception e) {
            // A throw out of the hook reaches the page as a bare network error; the reason is SENT,
            // and the load gate prints it (install.mjs serveInstall).
            String msg = e.getMessage() != null ? e.getMessage() : e.toString();
            return text(500, "Internal Server Error", msg);
        }
    }
}
