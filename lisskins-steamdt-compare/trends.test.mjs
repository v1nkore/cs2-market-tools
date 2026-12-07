import test from 'node:test';
import assert from 'node:assert/strict';
import {analyse,dailyBases} from './trends.mjs';
import {mergeDaily} from './update-charts.mjs';
const iso=t=>new Date(t*86400000).toISOString().slice(0,10);
function flat(last='2026-12-06',count=1000){
  const end=Date.parse(last)/86400000;
  return Object.fromEntries(Array.from({length:count},(_,i)=>[iso(end-count+i+1),100]));
}
const asOf='2026-12-06';
test('history requires a fresh chart and exact available past, never the future',()=>{
 const input=flat();
 assert.equal(analyse('X',input,'2026-12-07',100,12),null);
 assert.equal(analyse('X',input,asOf,null,12),null);
 const p=analyse('X',input,asOf,100,12);
 assert.equal(p.regime,'Боковик');assert.equal(p.entry,1260);
 assert.deepEqual(analyse('X',{...input,'2026-12-07':2000},asOf,100,12),p);
 const starts=p.matches.map(([d])=>Date.parse(d)/86400000);
 assert.ok(starts.length>=4);
 for(const t of starts) {
   assert.equal(starts.filter(x=>Math.abs(t-x)<30).length,1);
   assert.ok(iso(t+30)<'2025-10-01'||iso(t)>'2026-03-31');
   assert.ok(iso(t+30)<'2026-05-22'||iso(t)>'2026-05-29');
 }
});
test('isolated shock uses the daily median and never chases the current jump',()=>{
 const p=analyse('X',flat(),asOf,155,12);
 assert.equal(p.regime,'Всплеск');assert.equal(p.entry,1260);assert.equal(p.thin,true);
 assert.equal(p.matches.length,0);
});
test('news exclusions are collection specific and do not pull future events into the sample',()=>{
 const date='2026-07-09',history=flat(date,700);
 const p=analyse('Tec-9 | Whiteout (Field-Tested)',history,date,100,12);
 assert.match(p.patch,/Train/);assert.equal(p.thin,true);
 assert.ok(p.reactions.every(e=>e.date<=date));
 assert.equal(analyse('Other',history,date,100,12).patch,null);
});
test('chart refresh backfills gaps and preserves older history, using last valid ask per UTC day',()=>{
 const sec=s=>Date.parse(s)/1000;
 assert.deepEqual(mergeDaily({'2024-01-01':4},[[sec('2026-12-04')+600,120],[sec('2026-12-04'),100],[sec('2026-12-05'),109],[sec('2026-12-06'),0]]),{'2024-01-01':4,'2026-12-04':120,'2026-12-05':109});
});

test('crossing a regime boundary does not replace the historical sample',()=>{
  const h=flat(asOf,680);
  Object.keys(h).forEach((s,i)=>{h[s]=100+6*Math.sin(i/6)+2*Math.cos(i/2)});
  const yesterday=h['2026-12-05'];
  h['2026-11-29']=yesterday; // Isolate the daily threshold from the weekly one.
  const a=analyse('X',h,asOf,yesterday*1.11999,12);
  const b=analyse('X',h,asOf,yesterday*1.12001,12);
  assert.notEqual(a.regime,b.regime);
  assert.equal(a.anchor,b.anchor);
  assert.ok(Math.abs(a.entry-b.entry)<.2);
});

test('sustained repricing is followed gradually, a crash cuts the base immediately',()=>{
  const h=flat(asOf,600),dates=Object.keys(h);
  for(const d of dates.slice(-45)) h[d]=160;
  h[dates.at(-1)]=72;
  const a=dailyBases('X',h,asOf);
  assert.ok(a.at(-2).base>150);
  assert.ok(a.at(-1).base<=72);
  for (let i=1;i<a.length;i++) {
    assert.ok(a[i].ceiling<=a[i-1].ceiling*1.03+1e-9);
    assert.equal(h[a[i].anchorDate],a[i].base);
    assert.ok(a[i].base>0 && a[i].base<=a[i].spot);
  }
});

test('daily replay agrees with independent runs, with gaps, events and intraday quotes',()=>{
  const h=flat(asOf,470);
  Object.keys(h).forEach((s,i)=>{h[s]=110+12*Math.sin(i/8)+i*.09});
  delete h['2026-11-11'];
  const name='R8 Revolver | Blaze (Factory New)';
  const a=dailyBases(name,h,asOf);
  for (const date of ['2026-11-10','2026-11-13','2026-11-17','2026-11-21','2026-12-06']) {
    const price=a.find(x=>x.date===date);
    const p=analyse(name,h,date,price.spot,12);
    assert.equal(price.base,p.base);
    if (date==='2026-11-17') assert.match(p.patch,/Сингапур/);
    assert.equal(h[p.anchorDate],p.anchor);
  }
  const p=analyse(name,h,asOf,220,12);
  assert.equal(analyse(name,{...h,[asOf]:900},asOf+'T23:59:59Z',220,12).base,p.base);
  assert.equal(analyse(name,h,asOf,220,11).base,p.base);
  assert.ok(p.ceiling<=a.at(-2).ceiling*1.03+1e-9);
  assert.equal(analyse(name,h,'2026-11-18',150,12),null);
});

test('weak data never manufacture a fresh entry or an artificial price',()=>{
  const h=flat(asOf,190);
  for(const x of [0,-1,NaN,Infinity,'100']) {
    assert.equal(analyse('X',h,asOf,x,12),null);
    assert.equal(analyse('X',h,asOf,100,x),null);
  }
  for(const d of Object.keys(h).slice(-18,-10)) delete h[d];
  assert.equal(analyse('X',h,asOf,100,12),null);
  assert.equal(analyse('X',flat(asOf,99),asOf,100,12),null);
});

test('a gap above the ceiling cannot invent an unobserved historical value',()=>{
  const h=flat(asOf,500);
  for(const d of Object.keys(h).slice(-31)) h[d]=300;
  const t=analyse('X',h,asOf,300,12);
  assert.ok(t.gap && t.ceiling<300);
  assert.equal(t.anchor,300);
  assert.equal(t.base,300);
  const live=analyse('X',h,asOf,50,12);
  assert.equal(live.liveCap,true);
  assert.equal(live.anchor,300);
  assert.equal(live.base,50);
  assert.equal(live.entry,630);
});

test('Starcade FT uses the actual lower median and date, no fractional extrapolation',()=>{
  const h=flat('2026-12-07',180);
  const dates=Object.keys(h);
  for(const d of dates) h[d]=200;
  const recent=[186,188,185,185,186,185,185.8,180.5,178.88,174.5,174.49,173.99,173.45,171,162,
    151.99,150,169.5,162,155.5,160.99,161.5,157,154.7,152,151,150,150.4,192.99,210];
  dates.slice(-30).forEach((d,i)=>{h[d]=recent[i]});
  const t=analyse('Desert Eagle | Starcade (Field-Tested)',h,'2026-12-07',210,12.4069);
  assert.equal(t.anchor,171);
  assert.equal(t.anchorDate,'2026-11-21');
  assert.equal(t.atOrBelow,15);
  assert.equal(t.entry,2227.65);
  assert.equal(t.recent.length,30);
  assert.ok(t.trials>0 && t.hits<=t.trials);
});

test('a single low quote cannot depress the monthly reference for weeks',()=>{
  const h=flat(asOf,300);
  h['2026-12-05']=1;
  const t=analyse('X',h,asOf,100,12);
  assert.equal(t.base,100);
  assert.equal(t.anchorDate,asOf);
  assert.equal(t.recentMed,100);
});
