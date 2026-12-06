import fs from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
const base='https://www.steamdt.com/api/user/';
const headers={'User-Agent':'Mozilla/5.0',Accept:'application/json','Content-Type':'application/json',Origin:'https://www.steamdt.com','x-device':'1','x-device-id':'','x-app-version':'1.0.0','x-currency':'CNY',language:'en_US'};
const get=async(url,body)=>{
 const res=await fetch(base+url,{headers,signal:AbortSignal.timeout(18000),...(body?{method:'POST',body:JSON.stringify(body)}:{})});
 if(!res.ok)throw Error('SteamDT HTTP '+res.status);
 const out=await res.json();if(!out.success)throw Error(out.errorMsg||'SteamDT');return out.data;
};

export function mergeDaily(previous, raw) {
  // Preserve older dates when the rolling 3-year window advances.
  const merged={...previous};
  const points=raw.filter(r=>Array.isArray(r)&&Number.isFinite(+r[0])&&Number.isFinite(r[1])&&r[1]>0).sort((a,b)=>a[0]-b[0]);
  for(const [t,p] of points){
    const date=new Date(Number(t)*1000).toISOString().slice(0,10);
    if(date>='2024-01-01')merged[date]=p;
  }
  return merged;
}

export async function refreshCharts(names, progress, now=new Date(), loader=get) {
  const file=new URL('./youpin.daily.json',import.meta.url);
  const ids=JSON.parse(fs.readFileSync(new URL('./steamdt-items.json',import.meta.url)));
  const today=now.toISOString().slice(0,10);
  let rows={};
  if(fs.existsSync(file))rows=JSON.parse(fs.readFileSync(file));
  const pending=names.filter(n=>ids[n]&&!rows[n]?.[today]);
  if(!pending.length)return;
  const offset=Number((await loader('system-config/v1/default-config')).systemTime)-Date.now();
  if(!Number.isFinite(offset))throw Error('SteamDT: время сервера недоступно');
  for(const [i,name] of pending.entries()){
    progress({stage:'charts',done:i,total:pending.length,msg:name});
    const part=String(Date.now()+offset).slice(0,12);
    const timestamp=part+[...part].reduce((s,c)=>s+Number(c),0)%10;
    try {
      const raw=await loader('steam/type-trend/v2/item/details?timestamp='+timestamp,
        {itemId:ids[name],platform:'YOUPIN',typeDay:7,dateType:4,specialStyle:'',timestamp});
      const merged=mergeDaily(rows[name],raw);
      if(!merged[today])throw Error('нет сегодняшней точки');
      rows[name]=merged;
    } catch (err) {
      if(/429|too fast|403|timeout/i.test(err.message))break;
    }
    if(i+1<pending.length)await delay(900);
  }
  const temp=new URL('./youpin.daily.'+process.pid+'.tmp',import.meta.url);
  fs.writeFileSync(temp,JSON.stringify(rows));
  fs.renameSync(temp,file);
  const missing=pending.filter(n=>!rows[n]?.[today]);
  if(missing.length)throw Error('Не обновлены графики YouPin для '+missing.length+' позиций. Их лимиты скрыты.');
}
