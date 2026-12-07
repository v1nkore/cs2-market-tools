import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { bestPrice, goodLimit, withPriceLimit, withOffers, readOffers } from './offers.mjs';

const row = { name: 'Skin FN', lis_usd: 10, qty: 100, youpin_rub: 1100, buff_rub: 1000, c5_rub: 1200 };
const data = JSON.stringify({ status: 'success', last_update: 1796576326, items: [
  { id: 1, name: row.name, price: 10.50, stickers: [{ name: 'x} ,{ "🎁\\' }] },
  { id: 2, name: row.name, price: 10.51, unlock_at: 'later' },
  { id: 3, name: row.name, price: 10, unlock_at: 'later' },
  { id: 3, name: row.name, price: 10 },
  { id: 4, name: 'Skin MW', price: 1, stickers: [{ name: row.name }] },
] });
const read = text => readOffers(Readable.from(Array.from(Buffer.from(text), b => Buffer.of(b))), [row.name]);

test('streaming LIS export handles split UTF-8, exact wear, nested stickers and duplicate IDs', async () => {
  const { offers } = await read(data);
  const result = withOffers(row, offers.get(row.name), 100);
  assert.equal(offers.size, 1);
  assert.equal(result.qty, 3);
  assert.equal(result.good_limit_rub, 1050);
  assert.equal(result.good_qty, 2);
  assert.equal(result.lis_rub, 1000);
});

test('partial, malformed and failed listings never yield partial counts', async () => {
  for (const s of [data.slice(0,-1), data.slice(0,160), data.replace('success','error'),
    data.replace('},{', '}{'), data.replace('10.51','null')]) await assert.rejects(read(s));
});

test('pricing uses kopecks, rejects zeroes, and enforces both inclusive limits', () => {
  assert.equal(bestPrice({ ...row, c5_rub: 981.23 }), 981.23);
  assert.equal(goodLimit(981.23), 1030.29);
  assert.equal(goodLimit(3000), 3000);
  assert.equal(bestPrice({ buff_rub: -2, youpin_rub: 0, steam_rub: 2000 }), null);
  const capped = withOffers({ c5_rub: 3000 }, new Map([[1,3000],[2,3000.01]]), 1);
  assert.equal(capped.good_qty, 1);
  assert.equal(withOffers({ c5_rub: 981.23 }, new Map([[1,1030.30]]), 1).good_qty, 0);
  assert.equal(withOffers({}, new Map([[1,10]]), 100).good_qty, null);
});

test('grouped export only proves zero if even the minimum exceeds the ceiling', () => {
  assert.equal(withOffers(row, null, 100).good_qty, null);
  assert.equal(withOffers(row, null, 108).good_qty, 0);
  assert.equal(withOffers(row, null, 100).qty, 100);
});

test('saved listings use the current inclusive 5% ceiling even with stale counters', () => {
  const saved = { ...row, good_limit_rub: 1070, good_qty: 10,
    lis_levels: [[980,1], [1050,2], [1050.01,3], [1060,4]] };
  const current = withPriceLimit(saved);
  assert.equal(current.good_limit_rub, 1050);
  assert.equal(current.good_qty, 3);
  assert.deepEqual(withPriceLimit(current), current);
  assert.equal(withPriceLimit({...saved, c5_rub:900}).good_qty, 0);
});
