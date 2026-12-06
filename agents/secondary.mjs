import {n,iso,attempt,fetchData} from './common.mjs';

// Public, read-only futures endpoints. No trading API keys, no regional workarounds.
const H=3600000, GATE='https://api.gateio.ws/api/v4/futures/usdt',
  BITGET='https://api.bitget.com/api/v3/market';
const GD='https://www.gate.com/docs/developers/apiv4/en/futures/',
  BD='https://www.bitget.com/docs/catalog/market/derivatives';
const num=x=>typeof x==='number'||(typeof x==='string'&&x.trim()!=='')?n(x):null;
const positive=x=>num(x)>0?num(x):null;
const ratio=x=>num(x)!==null&&num(x)>=0?num(x)/(1+num(x)):null;
const share=(l,s)=>l!==null&&s!==null&&l>=0&&s>=0&&l<=1&&s<=1&&Math.abs(l+s-1)<=.002?l:null;
export const secondarySource=(venue,asset)=>venue==='Gate'?'Gate '+asset+'_USDT perpetual':'Bitget '+asset+'USDT perpetual';
const validAsset=a=>['BTC','ETH'].includes(a);
const blank=(venue,asset,now)=>({version:1,venue,asset,source:secondarySource(venue,asset),collectedAt:iso(now),oi:null,accounts:null,funding:null,topPositions:null});
function hourly(rows,time,value,now){
  const map=new Map(),cutoff=Math.floor(now/H)*H,seen=new Set();
  for(const x of Array.isArray(rows)?rows:[]){
    const t=time(x);
    if(t===null||!Number.isSafeInteger(t)||t%H||t>cutoff)continue;
    if(seen.has(t))return new Map();
    seen.add(t);
    const v=value(x);
    if(v!==null)map.set(t,v);
  }
  return map;
}
function combine(out,oi,accounts,unit,now){
  const cutoff=Math.floor(now/H)*H,hours=[cutoff,cutoff-H];
  const joined=hours.find(t=>oi.has(t)&&accounts.has(t));
  const o=joined??hours.find(t=>oi.has(t)),a=joined??hours.find(t=>accounts.has(t));
  const change=h=>o!==undefined&&oi.has(o-h*H)?(oi.get(o)/oi.get(o-h*H)-1)*100:null;
  if(o!==undefined)out.oi={quantity:oi.get(o),unit,at:iso(o),change4h:change(4),change24h:change(24)};
  if(a!==undefined)out.accounts={longShare:accounts.get(a),at:iso(a)};
  return out;
}
function funding(rate,hours,next,at,now,kind){
  if(rate===null||![1,2,4,8].includes(hours)||next===null||at===null||
    !Number.isSafeInteger(at)||at<now-5*60000||at>now+120000||
    next<=now||next>now+hours*H+120000)return null;
  return {ratePct:rate*100,intervalHours:hours,normalized8h:rate*100*8/hours,at:iso(at),nextAt:iso(next),kind};
}
export function parseGate(asset,raw,now,receivedAt=now){
  if(!validAsset(asset))return null;
  const out=blank('Gate',asset,now),c=raw.contract;
  // The stats endpoint is instrument-scoped; contract details must match.
  if(c?.name!==asset+'_USDT')return out;
  const rows=raw.stats,time=x=>num(x?.time)===null?null:num(x.time)*1000;
  combine(out,hourly(rows,time,x=>positive(x?.open_interest),now),hourly(rows,time,x=>ratio(x?.lsr_account),now),'contracts',now);
  const top=hourly(rows,time,x=>ratio(x?.top_lsr_size),now),t=Date.parse(out.accounts?.at);
  if(top.has(t))out.topPositions={longShare:top.get(t),at:iso(t)};
  // Indicative future settlement rate; Gate contract response has no observation timestamp.
  // Time is receipt time, not an exchange-generated timestamp.
  out.funding=funding(num(c.funding_rate_indicative),num(c.funding_interval)/3600,num(c.funding_next_apply)===null?null:num(c.funding_next_apply)*1000,receivedAt,now,'indicative-received');
  return out;
}
export function parseBitget(asset,raw,now){
  if(!validAsset(asset))return null;
  const out=blank('Bitget',asset,now),symbol=asset+'USDT';
  const ok=r=>r?.code==='00000'&&num(r.requestTime)!==null&&Math.abs(num(r.requestTime)-now)<=5*60000;
  const rows=ok(raw.oi)&&Array.isArray(raw.oi.data?.list)?raw.oi.data.list.filter(x=>x?.symbol===symbol):[];
  const useSingle=rows.some(x=>x.oneSideOpenInterest!=null);
  const accounts=ok(raw.accounts)?raw.accounts.data:null;
  combine(out,hourly(rows,x=>num(x.timestamp),x=>positive(useSingle?x.oneSideOpenInterest:x.openInterest),now),
    hourly(accounts,x=>num(x?.ts),x=>share(num(x?.longRatio),num(x?.shortRatio)),now),asset,now);
  const f=ok(raw.funding)&&Array.isArray(raw.funding.data)?raw.funding.data.find(x=>x?.symbol===symbol):null;
  if(f)out.funding=funding(num(f.fundingRate),num(f.fundingRateInterval),num(f.nextUpdate),num(raw.funding.requestTime),now,'current');
  return out;
}
const complete=x=>!!x?.accounts&&x.oi?.change4h!=null&&x.oi?.change24h!=null&&x.funding&&x.accounts.at===x.oi.at;
const score=x=>[!!x?.accounts,x?.oi?.change4h!=null,x?.oi?.change24h!=null,!!x?.funding].filter(Boolean).length;
export async function gateAgent(asset,diag,now=Date.now(),fetcher=fetchData){
  const symbol=asset+'_USDT',start=Date.now();
  const get=(name,path,validate)=>attempt(asset+' Gate · '+name,GD,async()=>{
    const r=await fetcher(GATE+path);
    if(!validate(r))throw Error('Gate: nieprawidłowa odpowiedź');
    return r;
  },diag);
  let receivedAt=now;
  const [stats,contract]=await Promise.all([
    get('Statystyki 1h','/contract_stats?contract='+symbol+'&interval=1h&limit=26',r=>Array.isArray(r)&&r.length>0),
    get('Kontrakt i funding','/contracts/'+symbol,r=>r?.name===symbol).then(r=>{receivedAt=now+Math.max(0,Date.now()-start);return r;})
  ]);
  const result=parseGate(asset,{stats,contract},now+Math.max(0,Date.now()-start),receivedAt);
  if(!complete(result))diag.push({name:asset+' Gate · kompletność',url:GD,status:'error',error:'Brak pełnych aktualnych danych 1h/4h/24h lub funding.',at:iso(Date.now())});
  return result;
}
export async function bitgetAgent(asset,diag,now=Date.now(),fetcher=fetchData){
  const symbol=asset+'USDT',start=Date.now();
  const get=(name,path,validate)=>attempt(asset+' Bitget · '+name,BD,async()=>{
    const r=await fetcher(BITGET+path);
    if(r?.code!=='00000'||!validate(r.data))throw Error('Bitget: nieprawidłowa odpowiedź');
    return r;
  },diag);
  const [oi,accounts,funding]=await Promise.all([
    get('OI history','/open-interest-history?symbol='+symbol+'&period=1h',d=>Array.isArray(d?.list)&&d.list.length>0),
    get('Long/short accounts','/futures-long-short?symbol='+symbol+'&period=1h',d=>Array.isArray(d)&&d.length>0),
    get('Funding','/current-fund-rate?category=USDT-FUTURES&symbol='+symbol,d=>Array.isArray(d)&&d.some(x=>x?.symbol===symbol))
  ]);
  const result=parseBitget(asset,{oi,accounts,funding},now+Math.max(0,Date.now()-start));
  if(!complete(result))diag.push({name:asset+' Bitget · kompletność',url:BD,status:'error',error:'Brak pełnych aktualnych danych 1h/4h/24h lub funding.',at:iso(Date.now())});
  return result;
}
// Two Gate requests per asset; Bitget only when Gate incomplete. Never splice venues.
export async function secondaryPositioningAgent(diag,now=Date.now(),fetcher=fetchData,sleep=ms=>new Promise(r=>setTimeout(r,ms))){
  const assets=['BTC','ETH'],start=Date.now();
  const selected=Object.fromEntries(await Promise.all(assets.map(async asset=>[asset,await gateAgent(asset,diag,now,fetcher)])));
  let usedFallback=false;
  for(const asset of assets){
    if(complete(selected[asset]))continue;
    if(usedFallback)await sleep(1100); // Bitget account endpoint: 1 request/sec/IP.
    usedFallback=true;
    const fallback=await bitgetAgent(asset,diag,now+Math.max(0,Date.now()-start),fetcher);
    if(complete(fallback)||score(fallback)>score(selected[asset]))selected[asset]=fallback;
  }
  return selected;
}
