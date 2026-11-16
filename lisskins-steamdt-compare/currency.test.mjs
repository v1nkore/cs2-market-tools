import assert from 'node:assert/strict';
import test from 'node:test';

import { chooseLisRubRate, fetchLisRubRate, LIS_CURRENCIES_URL, parseLisRubRate, resolveLisRubRate, steamdtRubCookie } from './currency.mjs';

test('fetches the official LIS RUB rate and records fresh provenance', async () => {
  const result = await fetchLisRubRate(async (url, options) => {
    assert.equal(url, LIS_CURRENCIES_URL);
    assert.equal(options.headers['Accept-Language'], 'en');
    return { ok: true, json: async () => ({ data: [{ name: 'usd', rate: '1' }, { name: 'rub', rate: '86.38' }] }) };
  });
  assert.equal(result.rate, 86.38);
  assert.equal(result.source, 'lis-skins:api');
  assert.equal(result.warning, null);
  assert.ok(Number.isFinite(Date.parse(result.updatedAt)));
});

test('does not accept a successful response without a positive RUB rate', async () => {
  for (const payload of [{ data: [] }, { data: [{ name: 'rub', rate: 0 }] }, { data: [{ name: 'rub', rate: 'bad' }] }]) {
    await assert.rejects(fetchLisRubRate(async () => ({ ok: true, json: async () => payload })), /корректный курс RUB/);
  }
});

test('tries LIS before a cached rate and preserves the old timestamp on failure', async () => {
  let requests = 0;
  const updatedAt = '2026-11-01T10:00:00.000Z';
  const result = await resolveLisRubRate(null, { usd_rate: 86.57, usd_rate_updated_at: updatedAt }, async () => {
    requests++;
    return { ok: false, status: 403 };
  });
  assert.equal(requests, 1);
  assert.equal(result.rate, 86.57);
  assert.equal(result.source, 'cached:data.json');
  assert.equal(result.updatedAt, updatedAt);
  assert.match(result.warning, /HTTP 403/);
  assert.match(result.warning, /Сохранённый|сохранённый/);
});

test('an explicit override does not make an unnecessary network request', async () => {
  const result = await resolveLisRubRate('86.38', null, () => { throw new Error('unexpected request'); });
  assert.equal(result.rate, 86.38);
  assert.equal(result.source, 'provided');
});

test('reads the LIS-SKINS RUB rate from the Nuxt payload', () => {
  const payload = '["rub","RUB","Ruble","86.57","₽"]';
  const rate = parseLisRubRate(payload);

  assert.equal(rate, 86.57);
  assert.equal(Math.round(2.2 * rate * 100) / 100, 190.45);
});

test('selects RUB in SteamDT before parsing', () => {
  assert.deepEqual(steamdtRubCookie(), {
    name: 'SDT_MonetaryUnit',
    value: JSON.stringify({ currency: 'RUB' }),
    domain: '.steamdt.com',
    path: '/',
  });
});

test('prefers an explicitly provided LIS-SKINS RUB rate', () => {
  const result = chooseLisRubRate('87.12', { usd_rate: 86.57, generatedAt: '2026-11-01T10:00:00.000Z' });
  assert.equal(result.rate, 87.12);
  assert.equal(result.source, 'provided');
});

test('falls back to the last successful LIS-SKINS RUB rate', () => {
  assert.deepEqual(
    chooseLisRubRate(null, { usd_rate: 86.57, generatedAt: '2026-11-01T10:00:00.000Z' }),
    { rate: 86.57, source: 'cached:data.json', updatedAt: '2026-11-01T10:00:00.000Z' },
  );
});

test('fails clearly when no LIS-SKINS RUB rate is available', () => {
  assert.throws(() => chooseLisRubRate(null, null), /не задан курс/);
});
