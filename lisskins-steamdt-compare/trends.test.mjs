import test from 'node:test';
import assert from 'node:assert/strict';
import {analyse,chartHistory} from './trends.mjs';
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
