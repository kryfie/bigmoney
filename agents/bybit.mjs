import {n,iso,attempt,fetchData} from './common.mjs';

// Public, read-only V5 mainnet data. Official alternate host; no API key.
// Each venue keeps its own observation timestamps and units.
const BASE='https://api.bytick.com/v5/market', DOC='https://bybit-exchange.github.io/docs/v5/market/', H=3600000;
const validTime=(t,now)=>t!==null&&t>=now-5*60000&&t<=now+120000;
const validNumber=x=>typeof x==='number'||(typeof x==='string'&&x.trim()!=='')?n(x):null;
export const bybitSource=asset=>'Bybit '+asset+'USDT perpetual';
export function parseBybitPositioning(asset,raw,now){
  if(!['BTC','ETH'].includes(asset))return null;
  const symbol=asset+'USDT',cutoff=Math.floor(now/H)*H;
  const rows=(r)=>r?.retCode===0&&validTime(validNumber(r.time),now)&&Array.isArray(r.result?.list)?r.result.list:[];
  const series=(rows,parse)=>{
    const map=new Map();
    for(const x of rows){
      const t=validNumber(x?.timestamp),v=parse(x);
      if(t===null||t%H||t>cutoff||v===null)continue;
      if(map.has(t))return new Map();
      map.set(t,v);
    }
    return map;
  };
  const oiRows=raw.oi?.result?.symbol===symbol&&raw.oi?.result?.category==='linear'?rows(raw.oi):[];
  const useSingle=oiRows.some(x=>x.singleOpenInterest!==undefined&&x.singleOpenInterest!==null);
  const oi=series(oiRows,x=>{
    // Prefer explicitly single-sided quantity when provided. The older field is
    // also in base asset units; never compare quantities between exchanges.
    const v=validNumber(useSingle?x.singleOpenInterest:x.openInterest);
    return v!==null&&v>0?v:null;
  });
  const accounts=series(rows(raw.accounts),x=>{
    if(x.symbol!==symbol)return null;
    const l=validNumber(x.buyRatio),s=validNumber(x.sellRatio);
    return l!==null&&s!==null&&l>=0&&s>=0&&l<=1&&s<=1&&Math.abs(l+s-1)<=.002?l:null;
  });
  const hours=[cutoff,cutoff-H];
  const joined=hours.find(t=>oi.has(t)&&accounts.has(t));
  const o=joined??hours.find(t=>oi.has(t)), a=joined??hours.find(t=>accounts.has(t));
  const change=h=>o!==undefined&&oi.has(o-h*H)?(oi.get(o)/oi.get(o-h*H)-1)*100:null;
  const tick=rows(raw.ticker).find(x=>x.symbol===symbol);
  const rate=validNumber(tick?.fundingRate),interval=validNumber(tick?.fundingIntervalHour),next=validNumber(tick?.nextFundingTime);
  const funding=rate!==null&&[1,2,4,8].includes(interval)&&next!==null&&next>now&&next<=now+interval*H+120000?
    {ratePct:rate*100,intervalHours:interval,normalized8h:rate*100*8/interval,at:iso(Number(raw.ticker.time)),nextAt:iso(next)}:null;
  const out={version:1,asset,source:bybitSource(asset),collectedAt:iso(now),
    oi:o===undefined?null:{quantity:oi.get(o),at:iso(o),change4h:change(4),change24h:change(24),unit:asset},
    accounts:a===undefined?null:{longShare:accounts.get(a),at:iso(a)},funding};
  return out;
}
export async function bybitPositioningAgent(asset,diag,now=Date.now(),fetcher=fetchData){
  if(!['BTC','ETH'].includes(asset))return null;
  const query='?category=linear&symbol='+asset+'USDT';
  const get=(name,doc,path)=>attempt(asset+' Bybit · '+name,DOC+doc,async()=>{
    const r=await fetcher(BASE+path);
    if(r?.retCode!==0||!Array.isArray(r.result?.list)||!r.result.list.length)throw Error('Bybit: brak poprawnych danych');
    return r;
  },diag);
  const [accounts,oi,ticker]=await Promise.all([
    get('Long/short accounts','long-short-ratio','/account-ratio'+query+'&period=1h&limit=5'),
    get('OI history','open-interest','/open-interest'+query+'&intervalTime=1h&limit=26'),
    get('Funding i ticker','tickers','/tickers'+query)
  ]);
  const result=parseBybitPositioning(asset,{accounts,oi,ticker},now);
  if(!result?.accounts||result.oi?.change4h==null||result.funding==null)diag.push({name:asset+' Bybit · porównywalność',url:DOC+'open-interest',status:'error',error:'Niepełne lub nieaktualne dane Bybit; brak nie oznacza zera.',at:iso(Date.now())});
  return result;
}
