// Локальная панель: отдаёт index.html и по кнопке запускает пересборку данных
// (scrape.mjs в дочернем процессе). После успешной пересборки файлы index.html,
// comparison.xlsx и data.json уже перезаписаны на диске; опционально коммитит и пушит.
//
//   node server.mjs            → http://localhost:8317
//   GIT_AUTOPUSH=0             → не коммитить/пушить (по умолчанию включено, если есть .git)

import { chartHistory } from './trends.mjs';
import { buildPlan } from './averaging.mjs';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolveLisRubRate } from './currency.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8317);
const REPO_ROOT = path.resolve(__dirname, '..');
const AUTOPUSH = process.env.GIT_AUTOPUSH !== '0' && fs.existsSync(path.join(REPO_ROOT, '.git'));

const state = { running: false, stage: null, done: 0, total: 0, msg: '', warning: null, error: null, finishedAt: null, gitResult: null, snapshot: null };
const readData = () => {
  const dataPath = path.join(__dirname, 'data.json');
  return fs.existsSync(dataPath) ? JSON.parse(fs.readFileSync(dataPath, 'utf8')) : null;
};
const startupUsdRate = Number(process.env.USD_RATE);
let manualUsdRate = Number.isFinite(startupUsdRate) && startupUsdRate > 0 ? startupUsdRate : null;
let currency = null;
try {
  currency = await resolveLisRubRate(manualUsdRate, readData());
  console.log(currency.warning || `Курс LIS-SKINS: ${currency.rate} ₽/$`);
} catch (error) {
  currency = { rate: null, source: null, updatedAt: null, warning: error.message };
  console.error('Не удалось получить курс LIS-SKINS:', error.message);
}

function runGitPush(cb) {
  const files = ['lisskins-steamdt-compare/index.html', 'lisskins-steamdt-compare/comparison.xlsx', 'lisskins-steamdt-compare/data.json', 'lisskins-steamdt-compare/snapshots/'];
  execFile('git', ['-C', REPO_ROOT, 'add', ...files], err => {
    if (err) return cb('git add: ' + err.message);
    execFile('git', ['-C', REPO_ROOT, 'commit', '-m', 'lisskins-steamdt-compare: auto-rebuild data'], err2 => {
      if (err2) return cb('git commit: ' + err2.message);
      execFile('git', ['-C', REPO_ROOT, 'push'], err3 => cb(err3 ? 'git push: ' + err3.message : 'ok'));
    });
  });
}

function startRebuild(listUrl, usdRate) {
  if (!fs.existsSync(path.join(__dirname, 'node_modules', 'playwright'))) {
    Object.assign(state, {
      running: false, stage: 'error', done: 0, total: 0, msg: '', finishedAt: null, gitResult: null,
      error: 'Зависимости не установлены. Выполните в папке проекта: npm install (браузер Chromium поставится автоматически), затем перезапустите сервер. На Windows проще запустить «Открыть панель.bat».',
    });
    return;
  }
  state.running = true;
  Object.assign(state, { stage: 'start', done: 0, total: 0, msg: '', warning: null, error: null, finishedAt: null, gitResult: null, snapshot: null });
  const args = [path.join(__dirname, 'scrape.mjs')];
  if (listUrl) args.push('--url', listUrl);
  // An empty UI field must keep the manually configured rate across rebuilds.
  const requestedUsdRate = Number(usdRate);
  if (Number.isFinite(requestedUsdRate) && requestedUsdRate > 0) manualUsdRate = requestedUsdRate;
  if (manualUsdRate != null) args.push('--usd-rate', String(manualUsdRate));
  const child = spawn(process.execPath, args, { cwd: __dirname, env: process.env });
  let buf = '';
  child.stdout.on('data', chunk => {
    buf += chunk.toString();
    let idx;
    while ((idx = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (line.startsWith('PROGRESS ')) {
        try { Object.assign(state, JSON.parse(line.slice(9))); } catch {}
      }
    }
  });
  let stderr = '';
  child.stderr.on('data', c => { stderr += c.toString(); });
  child.on('close', code => {
    if (code === 0) {
      const data = readData();
      currency = { rate: data.usd_rate, source: data.usd_rate_source, updatedAt: data.usd_rate_updated_at, warning: state.warning };
      state.stage = 'done';
      state.msg = 'файлы перезаписаны, исторический снимок сохранён';
      state.finishedAt = new Date().toISOString();
      if (AUTOPUSH) {
        state.stage = 'git';
        runGitPush(res => { state.gitResult = res; state.stage = 'done'; state.running = false; });
        return;
      }
    } else {
      let hint = '';
      if (/ERR_MODULE_NOT_FOUND|Cannot find package/i.test(stderr)) {
        hint = ' Похоже, не установлены зависимости — выполните: npm install';
      } else if (/Executable doesn't exist|playwright install/i.test(stderr)) {
        hint = ' Похоже, не установлен браузер — выполните: npx playwright install chromium';
      }
      state.error = 'scrape завершился с кодом ' + code + '.' + hint + (stderr ? ' | ' + stderr.slice(0, 400) : '');
      state.stage = 'error';
    }
    state.running = false;
  });
}

const MIME = { '.html': 'text/html; charset=utf-8', '.json': 'application/json; charset=utf-8', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'GET' && ['/api/averaging', '/portfolio'].includes(url.pathname)) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) ||
        !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.headers.host || '') ||
        ['cross-site', 'same-site'].includes(req.headers['sec-fetch-site'])) {
      res.writeHead(403); res.end(); return;
    }
    try {
      const file = path.join(__dirname, 'portfolio.local.json');
      const config = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {items: []};
      const data = readData();
      const history = config.items.length ? chartHistory(data) : new Map();
      const json = JSON.stringify(buildPlan(config, data, history));
      if (url.pathname === '/portfolio') {
        res.setHeader('Content-Type', MIME['.html']);
        const page = fs.readFileSync(path.join(__dirname, 'portfolio.html'), 'utf8');
        res.end(page.replace('/*PLAN_JSON*/', () => json.replaceAll('<', '\\u003c')));
      } else {
        res.setHeader('Content-Type', MIME['.json']);
        res.end(json);
      }
    } catch {
      res.writeHead(500); res.end('Не удалось загрузить план портфеля');
    }
    return;
  }
  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
    res.writeHead(200, { 'content-type': MIME['.html'], 'cache-control': 'no-store' });
    res.end(fs.readFileSync(path.join(__dirname, 'index.html')));
    return;
  }
  if (req.method === 'GET' && url.pathname === '/api/status') {
    res.writeHead(200, { 'content-type': MIME['.json'] });
    res.end(JSON.stringify(state));
    return;
  }
  if (req.method === 'GET' && url.pathname === '/api/currency') {
    res.writeHead(200, { 'content-type': MIME['.json'], 'cache-control': 'no-store' });
    res.end(JSON.stringify(currency));
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/rebuild') {
    if (state.running) { res.writeHead(409, { 'content-type': MIME['.json'] }); res.end(JSON.stringify({ error: 'already running' })); return; }
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      let listUrl = null;
      let usdRate = null;
      try {
        const input = JSON.parse(body || '{}');
        listUrl = input.url || null;
        usdRate = input.usdRate || null;
      } catch {}
      startRebuild(listUrl, usdRate);
      res.writeHead(200, { 'content-type': MIME['.json'] });
      res.end(JSON.stringify({ started: true }));
    });
    return;
  }
  if (req.method === 'GET' && ['/comparison.xlsx', '/data.json'].includes(url.pathname)) {
    const f = path.join(__dirname, url.pathname.slice(1));
    if (fs.existsSync(f)) {
      res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
      res.end(fs.readFileSync(f));
      return;
    }
  }
  res.writeHead(404); res.end('not found');
}).listen(PORT, () => {
  console.log(`lisskins-steamdt-compare: http://localhost:${PORT} (autopush: ${AUTOPUSH ? 'on' : 'off'})`);
});
