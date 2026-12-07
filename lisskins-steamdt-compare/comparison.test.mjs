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

test('personal columns keep remaining quantity separate from affordable stock and average goals', () => {
  const render = p => vm.runInNewContext(source('planCells') + '\nplanCells("X")', {planByName: new Map([['X',p]])});
  const item = {qty:3, targetQty:7, add:4, cost:6000, limit:1234.56, available:9, need:7};
  const cells = p => render(p).match(/<td[^>]*>.*?<\/td>/g).map(t=>t.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim());
  assert.deepEqual(cells(item), ['4 3 → 7', '1 234,56 Лотов: 9']);
  assert.deepEqual(cells({...item, available:0}), ['4 3 → 7','1 234,56 Лотов: 0']);
  assert.deepEqual(cells({...item, add:0, targetQty:3}), ['0 3 → 3','1 234,56 Справочно']);
  assert.deepEqual(cells({first:true,limit:150}), ['— Нет цели','150,00 Первый вход']);
  assert.deepEqual(cells(undefined), ['—','—']);
  assert.equal(cells({...item,hold:true,limit:null,entry:180,market:175,qty:2,cost:300})[1], '175,00 Ждать');
  assert.equal(cells({...item,hold:true,limit:null,entry:170,market:175,qty:2,cost:300.004})[1], '170,00 Ждать');
  assert.equal(cells({...item,limit:null,available:null})[1], '— Нет ориентира');
});

test('the comparison shows the actual YouPin observation even when a market cap binds',()=>{
  const p={qty:2,add:3,targetQty:5,entry:2227.65,limit:2100,market:2100,available:1,
    trend:{anchor:171,anchorDate:'2026-11-21',base:171,rate:12.4069,atOrBelow:15,recent:Array(30)}};
  const html=vm.runInNewContext(source('planCells')+'\nplanCells("X")',{planByName:new Map([['X',p]])});
  assert.match(html,/¥ 171,00 · 21.11/);
  assert.match(html,/15 из 30/);
  assert.match(html,/2.100,00<small>Лотов: 1/);
  assert.match(html,/Ограничено лимитом/);
});

test('the badge uses the same kopeck ceiling as the listing count', () => {
  const good = vm.runInNewContext('(' + source('isGoodPrice') + ')');
  assert.ok(good({lis:1050,limit:1050}));
  assert.ok(!good({lis:1050.01,limit:1050}));
  assert.ok(good({lis:3000,limit:3000}));
  assert.ok(!good({lis:3000.01,limit:3000}));
  assert.ok(!good({lis:100,limit:null}));
  assert.ok(!good({lis:0,limit:1050}));
});
