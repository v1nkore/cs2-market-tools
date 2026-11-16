import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { saveSnapshot } from './snapshot.mjs';

const fixture = () => ({
  generatedAt: '2026-11-16T09:30:45.123Z',
  listUrl: 'https://example.com/favorites',
  usd_rate: 86.38,
  usd_rate_source: 'cached:data.json',
  usd_rate_updated_at: '2026-11-15T13:26:29.005Z',
  cny_rate: 12.4,
  rows: [{ name: 'Example', lis_usd: 10, lis_rub: 863.8, buff_cny: 60, buff_rub: 744, youpin_rub: null }],
  failed: [{ name: 'Missing item', error: 'timeout' }],
});

function temporaryDirectory(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'lisskins-snapshot-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return path.join(directory, 'snapshots');
}

test('retains raw prices, failures and the original age of a cached rate', t => {
  const data = fixture();
  const saved = saveSnapshot(data, temporaryDirectory(t));
  assert.equal(saved.created, true);
  assert.deepEqual(JSON.parse(fs.readFileSync(saved.path, 'utf8')), data);
  assert.match(path.basename(saved.path), /^2026-11-16T09-30-45-123Z-[a-f0-9]{16}\.json$/);
});

test('successive rebuilds preserve earlier snapshots', t => {
  const directory = temporaryDirectory(t);
  const first = fixture();
  const savedFirst = saveSnapshot(first, directory);
  const second = fixture();
  second.generatedAt = '2026-11-16T09:40:45.123Z';
  second.rows[0].lis_usd = 11;
  const savedSecond = saveSnapshot(second, directory);
  assert.notEqual(savedFirst.path, savedSecond.path);
  assert.equal(fs.readdirSync(directory).length, 2);
  assert.deepEqual(JSON.parse(fs.readFileSync(savedFirst.path, 'utf8')), first);
});

test('same timestamp preserves different data and identical data is idempotent', t => {
  const directory = temporaryDirectory(t);
  const first = fixture();
  const savedFirst = saveSnapshot(first, directory);
  const savedAgain = saveSnapshot(first, directory);
  assert.equal(savedAgain.created, false);
  assert.equal(savedFirst.path, savedAgain.path);
  const second = fixture();
  second.rows[0].lis_usd = 20;
  assert.notEqual(saveSnapshot(second, directory).path, savedFirst.path);
  assert.deepEqual(JSON.parse(fs.readFileSync(savedFirst.path, 'utf8')), first);
});

test('invalid data cannot create a misleading historical snapshot', t => {
  const directory = temporaryDirectory(t);
  assert.throws(() => saveSnapshot({ ...fixture(), generatedAt: 'invalid' }, directory), /generatedAt/);
  assert.throws(() => saveSnapshot({ ...fixture(), rows: null }, directory), /rows/);
  assert.equal(fs.existsSync(directory), false);
});
