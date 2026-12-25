// Fast zero-dependency Node.js static + Qwen proxy server for Overdrive: Manhattan Edition
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.argv[2] || 8770);
const QWEN_PORT = Number(process.argv[3] || 8766);
const DQN_PORT = Number(process.argv[4] || 8768);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.wasm': 'application/wasm',
  '.hdr': 'application/octet-stream',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
};

function proxyLocal(req, res, targetPort, offlineBody) {
  const sendRequest = (bodyBuf) => {
    const headers = { 'content-type': req.headers['content-type'] || 'application/json' };
    if (bodyBuf && bodyBuf.length > 0) {
      headers['content-length'] = String(bodyBuf.length);
    }
    const opts = {
      hostname: '127.0.0.1',
      port: targetPort,
      path: req.url,
      method: req.method,
      headers,
      timeout: 48000,
    };
    const pr = http.request(opts, (up) => {
      res.writeHead(up.statusCode || 502, {
        'Content-Type': up.headers['content-type'] || 'application/json',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-store',
      });
      up.pipe(res);
    });
    pr.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(503, {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-store',
        });
      }
      res.end(offlineBody || '{"ok":false,"ready":false,"offline":true}');
    });
    if (bodyBuf && bodyBuf.length > 0) pr.write(bodyBuf);
    pr.end();
  };

  if (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH') {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => sendRequest(Buffer.concat(chunks)));
  } else {
    sendRequest(null);
  }
}

const server = http.createServer((req, res) => {
  const cleanUrl = (req.url || '/').split('?')[0];
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    });
    return res.end();
  }
  if (cleanUrl === '/favicon.ico') {
    res.writeHead(204, { 'Cache-Control': 'public, max-age=86400' });
    return res.end();
  }
  if (cleanUrl === '/health' || cleanUrl === '/agent-mind' || cleanUrl === '/chat' || cleanUrl === '/decision' || cleanUrl === '/agent-plan') {
    return proxyLocal(req, res, QWEN_PORT);
  }
  if (cleanUrl === '/health-world' || cleanUrl === '/world-state' || cleanUrl === '/economy-history' || cleanUrl === '/world-action' || cleanUrl.startsWith('/agent/')) {
    return proxyLocal(req, res, DQN_PORT, '{"ok":false,"ready":false,"offline":true,"agents":[]}');
  }
  const rel = path.normalize(decodeURIComponent(cleanUrl === '/' ? '/index.html' : cleanUrl)).replace(/^([/\\])+/, '');
  const full = path.resolve(ROOT, rel);
  if (!full.startsWith(ROOT)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  fs.stat(full, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      return res.end('Not found');
    }
    const ext = path.extname(full).toLowerCase();
    const cache = ext === '.html' || ext === '.js' || ext === '.css' || ext === '.json' ? 'no-store' : 'public, max-age=3600';
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': st.size,
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': cache,
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(full, { highWaterMark: 262144 }).pipe(res);
  });
});

server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;
server.listen(PORT, '127.0.0.1', () => {
  console.log(`Overdrive: Manhattan (Node.js) LIVE at http://127.0.0.1:${PORT}/ (Qwen -> :${QWEN_PORT}, DQN -> :${DQN_PORT})`);
});
