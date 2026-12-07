// Run locally with node check-trends.mjs. No portfolio, network or snapshots needed.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {dailyBases} from './trends.mjs';

const read=file=>JSON.parse(fs.readFileSync(new URL(file,import.meta.url),'utf8'));
const charts=read('./youpin.daily.json'), data=read('./data.json');
const day=s=>Date.parse(s)/86400000;
const iso=t=>new Date(t*86400000).toISOString().slice(0,10);
const median=a=>{
  const sorted=[...a].sort((x,y)=>x-y),mid=Math.floor(sorted.length/2);
  return sorted.length%2 ? sorted[mid] : (sorted[mid-1]+sorted[mid])/2;
};
const errors=[], byRegime=new Map();
let pairs=0, covered=0;
for (const {name} of data.rows) {
  const h=charts[name], series=dailyBases(name,h,data.generatedAt);
  if (!series.length) {console.warn('Нет истории для оценки', name);continue;}
  covered++;
  let prev;
  for (const x of series) {
    const t=day(x.date);
    assert.ok(x.base>0 && x.base<=x.spot, name+' '+x.date);
    assert.equal(h[x.anchorDate], x.anchor);
    assert.ok(day(x.anchorDate)<=t && day(x.anchorDate)>t-30);
    assert.equal(x.base,x.anchor);
    if (prev && t===day(prev.date)+1) {
      assert.ok(x.ceiling<=prev.ceiling*1.03+1e-9, name+' '+x.date);
      pairs++;
    }
    prev=x;
    // Weekly checkpoints. Only score dates with a complete observed future month.
    if (t%7!==0 || t+30>=Math.floor(day(data.generatedAt))) continue;
    const next=Array.from({length:30},(_,i)=>h[iso(t+i+1)]);
    if (!next.every(v=>Number.isFinite(v)&&v>0)) continue;
    const low=Math.min(...next.slice(2).map((_,i)=>median(next.slice(i,i+3))));
    const error=x.base/low-1;
    errors.push(error);
    if (!byRegime.has(x.regime)) byRegime.set(x.regime,[]);
    byRegime.get(x.regime).push(error);
  }
}
console.log('Позиций с историей',covered,'из',data.rows.length,'· соседних дней',pairs);
for (const [label,group] of [['Все',errors],...byRegime]) {
  if (!group.length) continue;
  const hit=group.filter(e=>e>=-1e-10).length/group.length;
  console.log(label,group.length,'· медианная абсолютная ошибка',
    (100*median(group.map(Math.abs))).toFixed(2)+'%','· минимум достигал ориентира',
    (100*hit).toFixed(1)+'%');
}
