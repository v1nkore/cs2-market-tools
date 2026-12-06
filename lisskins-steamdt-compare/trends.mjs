import fs from 'node:fs';
const DAY=86400000;
const day=s=>Date.parse(s)/DAY;
const iso=n=>new Date(n*DAY).toISOString().slice(0,10);
const median=values=>{
  const v=values.slice().sort((a,b)=>a-b), n=v.length;
  return (v[Math.floor((n-1)/2)]+v[Math.floor(n/2)])/2;
};
// Date, affected finishes, label. UTC announcement dates, not claims of causality.
export const events=[
  ['2024-10-02',/Starcade|Polysoup/,'Запуск Арсенала'],
  ['2025-03-31',/Whiteout|Latte Rush/,'Train 2025 в Арсенале'],
  ['2025-07-15',/.*/,'Защита обменов'],
  ['2025-10-01',/Starcade|Polysoup/,'Graphic Design выведена из Арсенала'],
  ['2025-10-22',/.*/,'Контракты из пяти тайных предметов'],
  ['2026-01-21',/Integrale/,'Inferno 2018 убрана из еженедельных наград'],
  ['2026-05-22',/.*/,'Сувенирные предметы в контрактах'],
  ['2026-07-08',/Whiteout|Latte Rush/,'Train 2025 выведена из Арсенала'],
  ['2026-11-17',/Integrale|Cerberus|Styx|Blaze|Whiteout|Latte Rush/,'Сингапур • изменение получения сувениров']
];
function state([d,w,m]){
  if(d>=.12 || w>=.20) return 'Всплеск';
  if(d<=-.12 || w<=-.15) return 'Резкое падение';
  if(Math.abs(m)<=.08 && Math.abs(w)<=.08) return 'Боковик';
  return w>.08 || (w>=-.08 && m>.08) ? 'Рост' : 'Снижение';
}
export function analyse(name,series,asOf,spot,rate) {
  if(!(rate>0 && spot>0 && series && Number.isFinite(Date.parse(asOf))))return null;
  const end=Math.floor(day(asOf));
  const byDay=new Map(Object.entries(series).filter(([s,v])=>s>='2024-01-01'&&day(s)<=end&&Number.isFinite(v)&&v>0).sort(([a],[b])=>a.localeCompare(b)).map(([s,v])=>[day(s),v]));
  if(byDay.size<100 || !byDay.has(end))return null;
  const first=byDay.keys().next().value;
  byDay.set(end,spot);
  const relevant=events.filter(([s,pattern])=>day(s)<=end && pattern.test(name));
  const features=t=>{
    const v=byDay.get(t);
    const a=[1,7,30].map(k=>v/byDay.get(t-k)-1);
    if(!a.every(Number.isFinite))return null;
    const month=Array.from({length:30},(_,i)=>byDay.get(t-i)).filter(Boolean);
    return [...a,v/Math.max(...month)-1];
  };
  const now=features(end); if(!now)return null;
  const regime=state(now), candidates=[];
  let excluded=0;
  for(let t=first+30;t<=end-30;t++){
    const f=features(t); if(!f || state(f)!==regime)continue;
    // Keep a whole forward month. Never treat the rapid repricing around a patch
    // or the unusual 2025/26 rally as an ordinary repeatable buying opportunity.
    const special=relevant.some(([s])=>day(s)>=t-7 && day(s)<=t+30);
    const boom=t+30>=day('2025-10-01') && t<=day('2026-03-31');
    if(special || boom){excluded++;continue;}
    const next=Array.from({length:30},(_,i)=>byDay.get(t+1+i));
    if(!next.every(Boolean))continue;
    const low=Math.min(...next.slice(2).map((_,i)=>median(next.slice(i,i+3))));
    const dist=f.reduce((s,x,i)=>s+Math.abs(Math.log1p(x)-Math.log1p(now[i])),0);
    candidates.push({t,dist,ratio:low/byDay.get(t)});
  }
  const selected=[];
  for(const x of candidates.sort((a,b)=>a.dist-b.dist||b.t-a.t)){
    if(selected.every(y=>Math.abs(x.t-y.t)>=30))selected.push(x);
    if(selected.length===8)break;
  }
  const recent=Array.from({length:30},(_,i)=>byDay.get(end-i)).filter(Boolean);
  const recentMed=median(recent);
  const patch=relevant.find(([s])=>end-day(s)<=7);
  // With few comparable months, show a return-to-range scenario, not a fitted probability.
  const thin=selected.length<4 || !!patch;
  const analogue=thin?1:Math.min(1,median(selected.map(x=>x.ratio)));
  // Do not chase a one-day spike past the recent central price.
  const factor=thin||regime==='Всплеск'?Math.min(analogue,recentMed/spot):analogue;
  const entry=Math.floor(spot*factor*rate*1.05*100+1e-7)/100;
  const reactions=relevant.filter(([s])=>byDay.has(day(s)-1)).map(([s,,label])=>{
    const prior=byDay.get(day(s)-1);
    const move=n=>byDay.has(day(s)+n)?(byDay.get(day(s)+n)/prior-1)*100:null;
    return {date:s,label,prior,week:move(7),month:move(30)};
  });
  const months=new Map();
  for(const [t,v] of byDay){
    const key=iso(t).slice(0,7);
    if(!months.has(key))months.set(key,[]);
    months.get(key).push(v);
  }
  const monthly=[...months].map(([key,values])=>[key,median(values)]);
  return {entry,regime,reactions,monthly,days:byDay.size,from:iso(first),to:iso(end),spot,recentMed,thin,
    patch:patch?.[2]??null,change:now.slice(0,3),excluded,
    matches:selected.map(x=>[iso(x.t),Math.round((x.ratio-1)*1000)/10]),factor};
}
export function chartHistory(data,file=new URL('./youpin.daily.json',import.meta.url)){
  const result=new Map();
  if(!data?.rows || !fs.existsSync(file))return result;
  let charts;
  try{charts=JSON.parse(fs.readFileSync(file,'utf8'));}catch{return result;}
  for(const r of data.rows){
    const info=analyse(r.name,charts[r.name],data.generatedAt,r.youpin_cny,data.cny_rate);
    if(info)result.set(r.name,info);
  }
  return result;
}
