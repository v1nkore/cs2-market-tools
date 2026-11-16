import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { readLisHistory } from './history.mjs';
import { saveSnapshot } from './snapshot.mjs';

function directory(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lisskins-history-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return path.join(root, 'snapshots');
}
const data = (day, rows, rate = 86) => ({ generatedAt: `2026-11-${day}T12:00:00.000Z`, usd_rate: rate, rows });
const row = (name, price) => ({ name, lis_rub: price, lis_usd: 10 });

test('the first current observation supplies both extremes before its snapshot exists', t => {
  const current = data(16, [row('Skin FN', 860)]);
  const h = readLisHistory(current, directory(t));
  assert.deepEqual(h.ranges['Skin FN'], { min: 860, max: 860, minAt: current.generatedAt, maxAt: current.generatedAt, count: 1 });
  assert.equal(h.since, current.generatedAt);
});

test('uses historical RUB prices without converting them at the current rate; separates wear', t => {
  const dir = directory(t);
  const first = data(14, [row('Skin FN', 800), row('Skin MW', 500)], 80);
  const second = data(15, [row('Skin FN', 1000)], 100);
  saveSnapshot(first, dir);
  saveSnapshot(second, dir);
  const current = data(16, [row('Skin FN', 900), row('New FT', 200)], 90);
  saveSnapshot(current, dir);
  const h = readLisHistory(current, dir);
  assert.deepEqual(h.ranges['Skin FN'], { min: 800, minAt: first.generatedAt, max: 1000, maxAt: second.generatedAt, count: 3 });
  assert.equal(h.ranges['Skin MW'].max, 500);
  assert.equal(h.ranges['New FT'].min, 200);
  assert.equal(h.since, first.generatedAt);
});

test('ignores missing and invalid prices and explicitly reports a corrupt snapshot', t => {
  const dir = directory(t);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'broken.json'), '{');
  const warnings = [];
  const h = readLisHistory(data(16, [null, row('Missing', null), row('Zero', 0), row('Negative', -1), row('Good', 20)]), dir, s => warnings.push(s));
  assert.deepEqual(Object.keys(h.ranges), ['Good']);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /broken.json/);
});

test('a historical report does not include observations from its future', t => {
  const dir = directory(t);
  saveSnapshot(data(17, [row('Skin', 1)]), dir);
  assert.equal(readLisHistory(data(16, [row('Skin', 100)]), dir).ranges.Skin.min, 100);
});
