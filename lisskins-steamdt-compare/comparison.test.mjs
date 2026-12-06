import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const html = fs.readFileSync(new URL('./index.html', import.meta.url), 'utf8');
const source = name => {
  const match = html.match(new RegExp(`function ${name}\\([^]*?\\n\\}`));
  assert.ok(match, `Missing ${name}`);
  return match[0];
};
const row = (name, lis, buff, youpin, c5 = null, steam = 1) =>
  [null, name, '', 1, lis, steam, buff, youpin, '', '', c5];

test('attaches historical extremes by full item name without changing the premium', () => {
  const history = { min: 800, max: 1200, minAt: '2026-11-14T12:00:00Z', maxAt: '2026-11-15T12:00:00Z' };
  const context = vm.createContext({ DATA: { rows: [row('Skin FN', 1100, 1000, 1000), row('Skin MW', 500, 500, 500)], history: { 'Skin FN': history } } });
  const rows = vm.runInContext(`${source('computeRows')}\ncomputeRows()`, context);
  assert.equal(rows[0].history.min, 800);
  assert.equal(rows[0].history.max, 1200);
  assert.equal(rows[0].diff, 10);
  assert.equal(rows[1].history.min, undefined);
});

test('premium uses the lowest valid quote across YouPin, BUFF and C5', () => {
  const context = vm.createContext({ DATA: { rows: [
    row('Example', 2736, 2596, 2546),
    row('Discount', 900, 1000, 1200),
    row('Same', 1000, 1000, 1000),
    row('Only BUFF', 1100, 1000, 0),
    row('Only YouPin', 1100, null, 1000),
    row('Missing China', 1000, 0, null),
    row('Invalid China', 1100, -1, 1000),
    row('Missing LIS', 0, 1000, 1000),
    row('C5', 1000, 1100, 1200, 800),
    row('Only C5', 1000, null, null, 1000),
    row('Bad C5', 1100, null, 1000, -10),
  ] } });
  const rows = vm.runInContext(`${source('computeRows')}\ncomputeRows()`, context);
  assert.ok(Math.abs(rows[0].diff - 7.462686567164179) < 1e-10);
  assert.equal(rows[0].bestChinaLabel, 'YouPin');
  assert.equal(rows[1].diff, -10);
  assert.equal(rows[1].bestChinaLabel, 'BUFF');
  assert.equal(rows[8].diff, 25);
  assert.equal(rows[8].bestChinaLabel, 'C5');
  assert.equal(rows[9].diff, 0);
  assert.equal(rows[2].diff, 0);
  for (const i of [3, 4, 6, 10]) assert.equal(rows[i].diff, 10);
  for (const i of [5, 7]) assert.equal(rows[i].diff, Infinity);
});

test('sorting puts discounts first, lower premiums next and missing prices last', () => {
  const context = vm.createContext({
    DATA: { rows: [row('High', 1200, 100, 1000), row('Missing', 1000, 0, 0),
      row('Low', 1050, 2000, 1000), row('Discount', 900, 1000, 1000, 990)] },
    document: { getElementById: () => ({ value: '' }) },
    renderStats: () => {},
    renderTable: rows => { context.rendered = rows; },
  });
  vm.runInContext(`${source('computeRows')}\nconst ALL_ROWS = computeRows();\n${source('applyFilterSort')}\napplyFilterSort()`, context);
  assert.deepEqual(Array.from(context.rendered, r => r.name), ['Discount', 'Low', 'High', 'Missing']);
});

test('summary marks a premium as a cost and avoids a fake zero without comparisons', () => {
  const elements = new Map();
  const context = vm.createContext({
    document: { getElementById: id => {
      if (!elements.has(id)) elements.set(id, { style: {} });
      return elements.get(id);
    } },
    fmt: String,
    fmtPct: n => `${n.toFixed(1)}%`,
  });
  vm.runInContext(source('renderStats'), context);
  context.rows = [{ lis: 1100, bestChina: 1000, diff: 10 }];
  vm.runInContext('renderStats(rows)', context);
  assert.equal(elements.get('stat-diff').textContent, '10.0%');
  assert.equal(elements.get('stat-diff').style.color, 'var(--bad)');
  context.rows = [{ lis: 900, bestChina: 1000, diff: -10 }];
  vm.runInContext('renderStats(rows)', context);
  assert.equal(elements.get('stat-diff').style.color, 'var(--good)');
  context.rows = [];
  vm.runInContext('renderStats(rows)', context);
  assert.equal(elements.get('stat-diff').textContent, '—');
});
