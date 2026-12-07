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
// All historical inputs and the daily rate limiter are in CNY. One observation
// per UTC day, including when the user never ran the local comparison that day.
const boomStart = day('2025-10-01'), boomEnd = day('2026-03-31');
const positive = v => Number.isFinite(v) && v > 0;
const month = 30, smoothing = 7, dailyGrowth = 1.03;

function features(prices, t, spot=prices.get(t)) {
  if (![spot, prices.get(t-1), prices.get(t-7), prices.get(t-month)].every(positive)) return null;
  const recent = [];
  for (let i=0; i<month; i++) if (prices.has(t-i)) recent.push([t-i,prices.get(t-i)]);
  if (recent.length < 24) return null;
  const change = [1,7,month].map(k => spot/prices.get(t-k)-1);
  const sorted = recent.map(([,v])=>v).sort((a,b)=>a-b);
  const vector = [...change, spot/Math.max(spot,sorted.at(-1))-1].map(Math.log1p);
  // Lower middle observation, never the average of two prices.
  return {spot, change, vector, recent, recentMed:sorted[Math.floor((sorted.length-1)/2)]};

}

function outcome(prices, t) {
  let low = Infinity;
  for (let i=1; i<=month; i++) {
    if (!prices.has(t+i)) return null;
    if (i>=3) low = Math.min(low, median([prices.get(t+i-2), prices.get(t+i-1), prices.get(t+i)]));
  }
  return low / prices.get(t);
}

// These examples explain comparable past moves. They cannot create an entry price.
function similarity(a,b) {
  const d = ((a[0]-b[0])/.08)**2 + ((a[1]-b[1])/.15)**2 +
            ((a[2]-b[2])/.25)**2 + ((a[3]-b[3])/.15)**2;
  return Math.max(0,1-d/16)**2 / (1+d);
}

function examples({prices,relevant,first,end}, vector) {
  const candidates=[], dates=relevant.map(([s])=>day(s));
  for (let t=first+month; t+month<end; t++) {
    if ((t+month>=boomStart && t-month<=boomEnd) ||
        dates.some(d=>Math.abs(d-t)<=month)) continue;
    const f=features(prices,t);
    if (!f) continue;
    const weight=similarity(vector,f.vector);
    if (weight) candidates.push({t,weight});
  }
  const matches=[];
  for (const {t} of candidates.sort((a,b)=>b.weight-a.weight || b.t-a.t)) {
    if (matches.some(x=>Math.abs(x.t-t)<month)) continue;
    const ratio=outcome(prices,t);
    if (ratio!=null) matches.push({t,ratio});
    if (matches.length===8) break;
  }
  return matches.map(x=>[iso(x.t),Math.round((x.ratio-1)*1000)/10]);
}

function prepare(name,series,asOf,spot) {
  const end=Math.floor(day(asOf));
  if (!positive(spot) || !series || !Number.isFinite(end)) return null;
  const prices=new Map(Object.entries(series)
    .filter(([s,v])=>s>='2024-01-01' && day(s)<=end && positive(v))
    .sort(([a],[b])=>a.localeCompare(b)).map(([s,v])=>[day(s),v]));
  if(prices.size<100 || !prices.has(end)) return null;
  // Preserve the actual archived point even if a newer intraday quote exists.
  const relevant=events.filter(([s,pattern])=>day(s)<=end && pattern.test(name));
  return {prices, relevant, first:prices.keys().next().value, end, spot};
}

function replay({prices,first,end,spot}) {
  const week=[], results=[];
  let seen=0, last=null;
  for (let t=first; t<=end; t++) {
    if (prices.has(t)) seen++;
    if (seen<100 || !prices.has(t)) continue;
    const f=features(prices,t,t===end ? spot : prices.get(t));
    if (!f) continue;
    while (week.length && week[0].t<=t-smoothing) week.shift();
    week.push({t,price:f.recentMed});
    const weekMedian=median(week.map(r=>r.price));
    // Smooth the monthly reference only. A single anomalously cheap offer
    // must not anchor subsequent weeks to that tick plus 3% per day.
    const maxUp=last ? last.ceiling*dailyGrowth**(t-last.t) : Infinity;
    const ceiling=Math.min(f.recentMed,(2*weekMedian+f.recentMed)/3,maxUp);
    const cap=Math.min(ceiling,f.spot);
    // The newest occurrence wins ties. Never interpolate through a price gap.
    let point=null, low=f.recent[0];
    for (const x of f.recent) {
      if (x[1]<low[1]) low=x;
      if (x[1]<=cap+1e-9 && (!point || x[1]>point[1])) point=x;
    }
    const [anchorDay,anchor]=point ?? low;
    const base=Math.min(anchor,f.spot);
    last={t,ceiling};
    results.push({t,spot:f.spot,base,anchor,anchorDay,ceiling,regime:state(f.change)});
  }
  return results;
}

// The outcome of each weekly check is only used for reporting, never for the price.
export function dailyBases(name,series,asOf) {
  if (!Number.isFinite(day(asOf))) return [];
  const data=prepare(name,series,asOf,series?.[iso(Math.floor(day(asOf)))]);
  if (!data) return [];
  return replay(data).map(x=>({...x,date:iso(x.t),anchorDate:iso(x.anchorDay)}));
}

export function analyse(name,series,asOf,spot,rate) {
  if (!positive(rate)) return null;
  const data=prepare(name,series,asOf,spot);
  if (!data) return null;
  const {prices:byDay,first,end,relevant}=data;
  const history=replay(data), result=history.at(-1);
  if (result?.t!==end) return null;
  const {base,anchor,anchorDay,ceiling,regime}=result;
  const {change,recent,recentMed,vector}=features(byDay,end,spot);
  const matches=examples(data,vector);
  const checks=history.filter(x=>x.t%7===0 && x.t+month<end);
  let hits=0, trials=0;
  for (const x of checks) {
    const ratio=outcome(byDay,x.t);
    if (ratio==null) continue;
    trials++;
    if (ratio*byDay.get(x.t)<=x.base+1e-9) hits++;
  }
  const entry=Math.floor(base*rate*1.05*100+1e-7)/100;
  if (!positive(entry)) return null;
  const patch=relevant.filter(([s])=>end-day(s)<=7).at(-1);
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
  return {entry,regime,reactions,monthly,days:byDay.size,from:iso(first),to:iso(end),
    spot,rate,change,patch:patch?.[2]??null,thin:matches.length<4 || !!patch,matches,
    base,anchor,anchorDate:iso(anchorDay),recentMed,ceiling,
    recent:recent.reverse().map(([t,v])=>[iso(t),v]),
    atOrBelow:recent.filter(([,v])=>v<=anchor).length,
    liveCap:spot<anchor, gap:anchor>ceiling+1e-9, hits,trials};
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
