"""Fast, resilient local server for Overdrive: Manhattan Edition.
Handles parallel GLB/JS/WASM streaming cleanly on Windows without ERR_CONNECTION_RESET
and proxies /health, /agent-mind, /chat, /decision to Qwen server on :8766.
"""
import argparse
import http.server
import os
import posixpath
import urllib.error
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.abspath(__file__))
QWEN_UPSTREAM = "http://127.0.0.1:8766"
DQN_UPSTREAM = "http://127.0.0.1:8768"

MIME_TYPES = {
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".glb": "model/gltf-binary",
    ".gltf": "model/gltf+json",
    ".wasm": "application/wasm",
    ".hdr": "application/octet-stream",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".svg": "image/svg+xml",
    ".txt": "text/plain; charset=utf-8",
}


class FastThreadingServer(http.server.ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True
    request_queue_size = 256


class ManhattanHandler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.0"

    def _safe_path(self, raw_path):
        clean = urllib.parse.unquote(raw_path.split("?", 1)[0])
        if clean == "/":
            clean = "/index.html"
        rel = posixpath.normpath(clean).lstrip("/")
        if rel.startswith("..") or "/../" in rel:
            return None
        full = os.path.normpath(os.path.join(ROOT, *rel.split("/")))
        try:
            if os.path.commonpath([ROOT, full]) != ROOT:
                return None
        except ValueError:
            return None
        return full

    def _send_cors(self, cache_header="public, max-age=3600"):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Cache-Control", cache_header)
        self.send_header("Connection", "close")

    def do_OPTIONS(self):
        self.send_response(204)
        self._send_cors("no-store")
        self.end_headers()

    def _send_json_bytes(self, code, data, content_type="application/json", send_body=True):
        try:
            self.send_response(code)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(data)))
            self._send_cors("no-store")
            self.end_headers()
            if send_body:
                self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, TimeoutError, OSError):
            pass

    def _proxy_upstream(self, base_url, method="GET", send_body=True):
        target = base_url + self.path
        body = None
        headers = {}
        if method == "POST":
            raw_len = self.headers.get("Content-Length", "0")
            try:
                length = int(raw_len)
            except (TypeError, ValueError):
                self._send_json_bytes(400, b'{"ok":false,"error":"invalid Content-Length"}', send_body=send_body)
                return
            if length < 0:
                self._send_json_bytes(400, b'{"ok":false,"error":"negative Content-Length"}', send_body=send_body)
                return
            if length > 65536:
                self._send_json_bytes(413, b'{"ok":false,"error":"payload too large"}', send_body=send_body)
                return
            body = self.rfile.read(length) if length > 0 else b"{}"
            headers["Content-Type"] = self.headers.get("Content-Type", "application/json")
        req = urllib.request.Request(target, data=body, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=48) as resp:
                data = resp.read()
                self._send_json_bytes(
                    resp.status,
                    data,
                    resp.headers.get("Content-Type", "application/json"),
                    send_body=send_body,
                )
        except urllib.error.HTTPError as e:
            data = e.read()
            self._send_json_bytes(
                e.code,
                data,
                e.headers.get("Content-Type", "application/json") if e.headers else "application/json",
                send_body=send_body,
            )
        except Exception:
            out = b'{"ok":false,"ready":false,"offline":true,"agents":[]}'
            self._send_json_bytes(503, out, "application/json", send_body=send_body)

    def _serve_file(self, send_body=True):
        clean = self.path.split("?", 1)[0]
        if clean == "/favicon.ico":
            self.send_response(204)
            self._send_cors("public, max-age=86400")
            self.end_headers()
            return
        if clean == "/health":
            self._proxy_upstream(QWEN_UPSTREAM, "GET", send_body=send_body)
            return
        if clean in ("/health-world", "/world-state", "/economy-history") or clean.startswith("/agent/"):
            self._proxy_upstream(DQN_UPSTREAM, "GET", send_body=send_body)
            return
        fpath = self._safe_path(self.path)
        if not fpath or not os.path.isfile(fpath):
            try:
                self.send_response(404)
                self.send_header("Content-Length", "0")
                self._send_cors("no-store")
                self.end_headers()
            except OSError:
                pass
            return
        ext = os.path.splitext(fpath)[1].lower()
        ctype = MIME_TYPES.get(ext, "application/octet-stream")
        cache = "no-store" if ext in (".html", ".js", ".mjs", ".css", ".json") else "public, max-age=3600"
        size = os.path.getsize(fpath)
        try:
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(size))
            self._send_cors(cache)
            self.end_headers()
            if send_body:
                with open(fpath, "rb") as f:
                    while True:
                        buf = f.read(262144)
                        if not buf:
                            break
                        self.wfile.write(buf)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, TimeoutError, OSError):
            pass

    def do_HEAD(self):
        self._serve_file(send_body=False)

    def do_GET(self):
        self._serve_file(send_body=True)

    def do_POST(self):
        clean = self.path.split("?", 1)[0]
        if clean in ("/agent-mind", "/chat", "/decision", "/agent-plan"):
            self._proxy_upstream(QWEN_UPSTREAM, "POST")
            return
        if clean == "/world-action":
            self._proxy_upstream(DQN_UPSTREAM, "POST")
            return
        self.send_response(404)
        self.end_headers()

    def log_message(self, fmt, *args):
        pass


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8770)
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--qwen-url", default="http://127.0.0.1:8766")
    ap.add_argument("--dqn-url", default="http://127.0.0.1:8768")
    args = ap.parse_args()
    QWEN_UPSTREAM = args.qwen_url.rstrip("/")
    DQN_UPSTREAM = args.dqn_url.rstrip("/")
    server = FastThreadingServer((args.host, args.port), ManhattanHandler)
    print(f"Overdrive: Manhattan Edition LIVE at http://{args.host}:{args.port}/ (Qwen -> {QWEN_UPSTREAM}, DQN -> {DQN_UPSTREAM})", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down.", flush=True)
