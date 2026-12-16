// 당직ON 기관 내부 서버 (구조 전환: Cloudflare Pages → 기관 안 Node 서버 한 대)
//   - 화면(index.html · admin.html · qr.html · js · css …)을 그대로 내보내고
//   - /api/<이름> 요청은 functions/api/<이름>.js(예전 Cloudflare 서버 함수 코드 그대로)에 넘깁니다.
//   - DB는 SQLite 파일 하나(node:sqlite). migrations/*.sql을 처음 켤 때 차례로 실행합니다.
//   - AI는 기관 내부 모델(OpenAI 호환 주소), 받아 적기는 기관 내부 Whisper 서버를 부릅니다(설정: env.example).
// 실행: Node 22.5 이상.  node server/server.mjs   (설정 파일: 저장소 최상위 .env — 저장소에 올리지 않음)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openDb } from './db.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// .env 읽기 (KEY=VALUE 한 줄씩, # 주석). 이미 있는 환경 변수가 먼저입니다.
function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!m || line.trim().startsWith('#')) continue;
    let v = m[2];
    if (/^(['"]).*\1$/.test(v)) v = v.slice(1, -1); else v = v.replace(/\s+#.*$/, '').trim();   // 줄 끝 # 설명은 값이 아님
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
}
loadEnv(process.env.ENV_FILE || path.join(ROOT, '.env'));

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '127.0.0.1';
const DB = openDb(path.resolve(ROOT, process.env.DB_PATH || 'data/dangjikon.sqlite'), path.join(ROOT, 'migrations'));
// 서버 함수에 넘기는 env: 설정 값(글자) + DB. Cloudflare 전용 연결(env.AI)은 없습니다.
const ENV = Object.assign({}, process.env, { DB });

// 내보내는 화면 파일만 허용 (.env · data · server · migrations · functions · .git 은 내보내지 않음)
const PUBLIC_FILES = new Set(['index.html', 'admin.html', 'qr.html', 'sw.js', 'manifest.webmanifest']);
const PUBLIC_DIRS = ['css/', 'js/', 'icons/', 'vendor/'];
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };
const MAX_BODY = 30 * 1024 * 1024;   // 녹음 파일(받아 적기) 기준 여유

const handlers = new Map();
async function apiModule(name) {
  if (!/^[a-z-]{1,30}$/.test(name)) return null;
  if (!handlers.has(name)) {
    const file = path.join(ROOT, 'functions', 'api', name + '.js');
    handlers.set(name, fs.existsSync(file) ? await import(pathToFileURL(file).href) : null);
  }
  return handlers.get(name);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []; let n = 0;
    req.on('data', (c) => { n += c.length; if (n > MAX_BODY) { reject(Object.assign(new Error('too large'), { code: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function send(res, r) {
  const headers = {};
  r.headers.forEach((v, k) => { headers[k] = v; });
  res.writeHead(r.status, headers);
  res.end(Buffer.from(await r.arrayBuffer()));
}
function sendJson(res, status, obj) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(obj));
}

async function api(req, res, url) {
  const mod = await apiModule(url.pathname.slice(5).replace(/\/+$/, ''));
  if (!mod) return sendJson(res, 404, { error: '없는 주소입니다' });
  const method = req.method.toUpperCase();
  const fn = mod['onRequest' + method[0] + method.slice(1).toLowerCase()] || mod.onRequest;
  if (typeof fn !== 'function') return sendJson(res, 405, { error: '지원하지 않는 요청' });
  let body;
  if (method !== 'GET' && method !== 'HEAD') {
    try { body = await readBody(req); } catch (e) { return sendJson(res, e.code === 413 ? 413 : 400, { error: e.code === 413 ? '요청이 너무 큽니다' : '요청을 읽지 못했습니다' }); }
  }
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v); else if (Array.isArray(v)) headers.set(k, v.join(', '));
  const request = new Request(url.href, { method, headers, body: body && body.length ? body : undefined });
  const later = [];
  const r = await fn({ request, env: ENV, params: {}, waitUntil: (p) => later.push(Promise.resolve(p).catch((e) => console.error('[waitUntil]', e))) });
  await send(res, r);
  await Promise.all(later);
}

function serveFile(req, res, url) {
  let rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
  if (rel === '') rel = 'index.html';
  if (rel.includes('..') || rel.includes('\\') || !(PUBLIC_FILES.has(rel) || PUBLIC_DIRS.some((d) => rel.startsWith(d)))) { res.writeHead(404); return res.end('Not found'); }
  const file = path.join(ROOT, rel);
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'content-length': st.size, 'cache-control': rel === 'sw.js' ? 'no-cache' : 'public, max-age=300' });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://' + (req.headers.host || HOST + ':' + PORT));
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
    serveFile(req, res, url);
  } catch (e) {
    console.error('[server]', req.method, url.pathname, e);
    if (!res.headersSent) sendJson(res, 500, { error: '서버 오류' }); else res.end();
  }
}).listen(PORT, HOST, () => {
  console.log('당직ON 서버: http://' + HOST + ':' + PORT + '  (DB ' + (process.env.DB_PATH || 'data/dangjikon.sqlite') + ')');
  if (!process.env.DEMO_PASSCODE) console.warn('  · DEMO_PASSCODE가 없어 /api 서버 저장 · AI가 503을 냅니다 (.env 확인)');
  if (!process.env.AI_BASE_URL) console.warn('  · AI_BASE_URL이 없어 AI 기능은 꺼집니다 (당직자가 직접 입력)');
  if (!process.env.STT_BASE_URL) console.warn('  · STT_BASE_URL이 없어 녹음 받아 적기는 꺼집니다');
});
