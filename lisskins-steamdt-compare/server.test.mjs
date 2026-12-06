import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const sourceDir = process.env.COMPARE_SOURCE_DIR || path.dirname(fileURLToPath(import.meta.url));

test('blank rebuild keeps the configured manual rate, and later manual overrides persist', { timeout: 10000 }, async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'compare-currency-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  for (const file of ['server.mjs', 'currency.mjs', 'averaging.mjs', 'trends.mjs']) await fs.copyFile(path.join(sourceDir, file), path.join(dir, file));
  await fs.mkdir(path.join(dir, 'node_modules', 'playwright'), { recursive: true });
  await fs.writeFile(path.join(dir, 'data.json'), JSON.stringify({ usd_rate: 87.07, usd_rate_source: 'provided', usd_rate_updated_at: '2026-12-04T02:54:54.539Z' }));
  // Replace only external collection; exercise the real HTTP handler, child args,
  // currency resolver, cached fallback and successful-rebuild state update.
  await fs.writeFile(path.join(dir, 'scrape.mjs'), `
    import fs from 'node:fs';
    import { resolveLisRubRate } from './currency.mjs';
    const index = process.argv.indexOf('--usd-rate');
    const explicit = index < 0 ? null : process.argv[index + 1];
    const old = JSON.parse(fs.readFileSync('data.json', 'utf8'));
    const currency = await resolveLisRubRate(explicit, old, async () => ({ ok: false, status: 403 }));
    fs.writeFileSync('data.json', JSON.stringify({ ...old, usd_rate: currency.rate, usd_rate_source: currency.source, usd_rate_updated_at: currency.updatedAt }));
    console.log('PROGRESS ' + JSON.stringify({ warning: currency.warning }));
  `);
  const probe = net.createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const child = spawn(process.execPath, ['server.mjs'], { cwd: dir, env: { ...process.env, PORT: String(port), USD_RATE: '87.57', GIT_AUTOPUSH: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(async () => { if (child.exitCode === null) { child.kill(); await once(child, 'close'); } });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  const base = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch(base + '/api/currency'); if (r.ok) { assert.equal((await r.json()).rate, 87.57); ready = true; break; } } catch {}
    await delay(20);
  }
  assert.ok(ready, 'server did not start: ' + output);
  for (const [body, expected] of [[{ usdRate: null }, 87.57], [{ usdRate: 88.25 }, 88.25], [{ usdRate: null }, 88.25]]) {
    assert.equal((await fetch(base + '/api/rebuild', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).status, 200);
    let status;
    for (let i = 0; i < 100; i++) { status = await (await fetch(base + '/api/status')).json(); if (!status.running) break; await delay(20); }
    assert.equal(status.running, false, 'rebuild did not finish');
    assert.equal(status.error, null);
    const data = JSON.parse(await fs.readFile(path.join(dir, 'data.json'), 'utf8'));
    assert.equal(data.usd_rate, expected, 'blank rebuild must not fall back to stale data.json after LIS 403');
    assert.equal(status.warning, null);
    assert.equal((await (await fetch(base + '/api/currency')).json()).rate, expected);
  }
});
