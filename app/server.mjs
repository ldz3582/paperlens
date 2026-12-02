// PaperLens 本地服务器：静态文件 + 网络代理（规避 CORS、支持流式 AI）
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 4173;
const OPEN = process.argv.includes('--open');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.pdf': 'application/pdf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.map': 'application/json',
};

function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'access-control-allow-origin': '*',
  });
  res.end(body);
}

function readBody(req, limit = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('payload too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function handleProxy(req, res) {
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('access-control-allow-headers', '*');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  if (req.method !== 'POST') { json(res, 405, { error: 'method not allowed' }); return; }

  let payload;
  try {
    payload = JSON.parse(await readBody(req));
  } catch (e) {
    json(res, 400, { error: `bad request: ${e.message}` });
    return;
  }
  const { url, method = 'GET', headers = {}, body = null } = payload || {};
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) {
    json(res, 400, { error: 'invalid url' });
    return;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 180000);
  try {
    const upstream = await fetch(url, {
      method,
      headers,
      body: body == null ? undefined : (method === 'GET' || method === 'HEAD' ? undefined : body),
      signal: controller.signal,
      redirect: 'follow',
    });
    clearTimeout(timer);
    const outHeaders = {
      'content-type': upstream.headers.get('content-type') || 'application/octet-stream',
      'cache-control': 'no-store',
      'access-control-allow-origin': '*',
    };
    res.writeHead(upstream.status, outHeaders);
    if (upstream.body) {
      Readable.fromWeb(upstream.body).pipe(res);
    } else {
      res.end();
    }
  } catch (e) {
    clearTimeout(timer);
    if (!res.headersSent) json(res, 502, { error: `upstream failed: ${e.message}` });
    else res.end();
  }
}

function serveStatic(req, res) {
  const pathname = decodeURIComponent((req.url || '/').split('?')[0]);
  let rel = pathname === '/' ? '/index.html' : pathname;
  const filePath = path.join(ROOT, path.normalize(rel));
  if (!filePath.startsWith(ROOT)) { res.writeHead(403); res.end('forbidden'); return; }

  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('404 Not Found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const headers = {
      'content-type': MIME[ext] || 'application/octet-stream',
      'content-length': stat.size,
      'cache-control': (ext === '.html' || ext === '.css' || ext === '.js' || ext === '.mjs') ? 'no-store' : 'public, max-age=86400',
    };
    res.writeHead(200, headers);
    if (req.method === 'HEAD') { res.end(); return; }
    fs.createReadStream(filePath).pipe(res);
  });
}

const server = http.createServer((req, res) => {
  const pathname = (req.url || '/').split('?')[0];
  if (pathname === '/api/health') { json(res, 200, { ok: true, proxy: true, version: 1 }); return; }
  if (pathname === '/api/proxy') { handleProxy(req, res); return; }
  if (pathname.startsWith('/api/')) { json(res, 404, { error: 'not found' }); return; }
  serveStatic(req, res);
});

function openBrowser(url) {
  if (!OPEN) return;
  import('node:child_process').then(({ spawn }) => {
    if (process.platform === 'darwin') {
      // 优先用 Chrome 的 app 模式，得到一个没有地址栏的独立窗口
      const p = spawn('open', ['-na', 'Google Chrome', '--args', `--app=${url}`], { stdio: 'ignore' });
      p.on('exit', (code) => {
        if (code !== 0) spawn('open', [url], { stdio: 'ignore', detached: true }).unref();
      });
    } else if (process.platform === 'win32') {
      spawn('cmd', ['/c', 'start', '', url], { stdio: 'ignore', detached: true }).unref();
    } else {
      spawn('xdg-open', [url], { stdio: 'ignore', detached: true }).unref();
    }
  });
}

function listen(port, attempt = 0) {
  server.listen(port, '127.0.0.1', () => {
    const url = `http://127.0.0.1:${port}/`;
    console.log('\n  PaperLens 已启动');
    console.log(`  ${url}`);
    console.log('\n  按 Ctrl+C 停止\n');
    openBrowser(url);
  });
  server.once('error', async (err) => {
    if (err.code === 'EADDRINUSE') {
      if (attempt === 0) {
        // 如果占用端口的就是 PaperLens，直接打开已有实例，避免端口变化导致本地数据“消失”
        try {
          const r = await fetch(`http://127.0.0.1:${port}/api/health`);
          if (r.ok) {
            const j = await r.json();
            if (j && j.ok) {
              console.log(`\n  PaperLens 已在运行：http://127.0.0.1:${port}/`);
              openBrowser(`http://127.0.0.1:${port}/`);
              process.exit(0);
            }
          }
        } catch { /* 继续尝试下一个端口 */ }
      }
      if (attempt < 20) { listen(port + 1, attempt + 1); return; }
    }
    console.error('启动失败：', err.message);
    process.exit(1);
  });
}

listen(PORT);
