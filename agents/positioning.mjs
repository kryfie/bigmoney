import {n,iso,attempt,fetchData} from './common.mjs';
import {binanceCandles,flow} from './market.mjs';
const BN='https://fapi.binance.com', H=3600000;
const DOC='https://developers.binance.com/docs/derivatives/usds-margined-futures/market-data/rest-api/';
const q=(xs,p)=>{const a=[...xs].sort((a,b)=>a-b);return a[Math.floor((a.length-1)*p)];};
const normHours=ms=>{const h=Math.round(ms/H);return [1,2,4,8].includes(h)&&Math.abs(ms-h*H)<60000?h:null;};
// Each input series is validated and bounded by the observation cutoff.
// OI quantity, not USD valuation, avoids counting rising prices as new positions.
export function parsePositioning(asset,raw,now){
  const symbol=asset+'USDT', cutoff=Math.floor(now/H)*H;
  const hourly=(xs,parse)=>{
    if(!Array.isArray(xs))return [];
    const map=new Map();
    for(const x of xs){const t=n(x.timestamp),v=parse(x);if(x.symbol!==symbol||t===null||t%H!==0||t>cutoff||v===null)continue;if(map.has(t))return [];map.set(t,{t,v});}
    return [...map.values()].sort((a,b)=>a.t-b.t);
  };
  const last=rows=>rows.length&&cutoff-rows.at(-1).t<=H?rows.at(-1):null;
  const oi=hourly(raw.oi,x=>n(x.sumOpenInterest)>0?n(x.sumOpenInterest):null),o=last(oi);
  const old=h=>o?oi.find(x=>x.t===o.t-h*H):null;
  const change=h=>old(h)?(o.v/old(h).v-1)*100:null;
  // Binance USD-M top-position endpoint returns longAccount/shortAccount on live responses.
  // They mean position proportions for this endpoint, not the number of people.
  const share=x=>{const l=n(x.longPosition??x.longAccount),s=n(x.shortPosition??x.shortAccount);return l!==null&&s!==null&&l>=0&&s>=0&&Math.abs(l+s-1)<=.002?l:null;};
  const all=last(hourly(raw.accounts,share)),top=last(hourly(raw.top,share));
  const history=Array.isArray(raw.history)?raw.history.filter(x=>x.symbol===symbol&&n(x.fundingTime)>0&&x.fundingTime<=now&&n(x.fundingRate)!==null).sort((a,b)=>a.fundingTime-b.fundingTime):[];
  const p=raw.premium, prev=history.at(-1),hours=prev&&p?normHours(n(p.nextFundingTime)-n(prev.fundingTime)):null;
  const normalized=[];
  if(new Set(history.map(x=>Math.round(Number(x.fundingTime)/60000))).size===history.length){
    for(let i=1;i<history.length;i++){
      const x=history[i],h=normHours(Number(x.fundingTime)-Number(history[i-1].fundingTime));
      if(h&&x.fundingTime>=now-7*24*H)normalized.push(Number(x.fundingRate)*100*8/h);
    }
  }
  const time=n(p?.time),rawRate=n(p?.lastFundingRate);
  const current=p?.symbol===symbol&&time!==null&&Math.abs(now-time)<=5*60000&&hours&&n(p.nextFundingTime)>now&&rawRate!==null?rawRate*100*8/hours:null;
  const futures=Array.isArray(raw.candles)?flow(binanceCandles(raw.candles,now),4):null;
  return {version:1,asset,source:'Binance '+symbol+' perpetual',collectedAt:iso(now),
    oi:o?{quantity:o.v,at:iso(o.t),change4h:change(4),change24h:change(24),unit:asset}:null,
    accounts:all?{longShare:all.v,at:iso(all.t)}:null,topPositions:top?{longShare:top.v,at:iso(top.t)}:null,
    funding:current!==null?{ratePct:rawRate*100,intervalHours:hours,normalized8h:current,at:iso(time),nextAt:iso(n(p.nextFundingTime)),baselineCount:normalized.length,baselineP10:normalized.length>=12?q(normalized,.1):null,baselineP90:normalized.length>=12?q(normalized,.9):null}:null,
    futuresFlow4h:futures&&Date.parse(futures.endAt)===cutoff?futures:null};
}
export async function positioningAgent(asset,diag,now=Date.now(),fetcher=fetchData,okxBackup=undefined){
  if(!['BTC','ETH'].includes(asset))return null;
  const sym=asset+'USDT',params='?symbol='+sym,period=params+'&period=1h&limit=26';
  const get=(name,doc,path)=>attempt(asset+' positioning · '+name,DOC+doc,()=>fetcher(BN+path),diag);
  const [oi,accounts,top,history,premium,candles]=await Promise.all([
    get('OI history','Open-Interest-Statistics','/futures/data/openInterestHist'+period),
    get('Long/short accounts','Long-Short-Ratio','/futures/data/globalLongShortAccountRatio'+period),
    get('Top positions','Top-Trader-Long-Short-Ratio','/futures/data/topLongShortPositionRatio'+period),
    get('Funding history','Get-Funding-Rate-History','/fapi/v1/fundingRate'+params+'&limit=100'),
    get('Premium index','Mark-Price','/fapi/v1/premiumIndex'+params),
    get('Futures flow','Kline-Candlestick-Data','/fapi/v1/klines'+params+'&interval=1h&limit=8')
  ]);
  const primary=parsePositioning(asset,{oi,accounts,top,history,premium,candles},now);
  if(primary.oi?.change4h!=null&&primary.accounts&&primary.funding?.baselineCount>=12&&primary.futuresFlow4h)return primary;
  const backup=okxBackup??await okxPositioningAgent(asset,diag,now,fetcher);
  const score=x=>[x.oi?.change4h!=null,!!x.accounts,x.funding?.baselineCount>=12,!!x.futuresFlow4h,!!x.topPositions].filter(Boolean).length;
  return score(backup)>score(primary)?backup:primary;
}

// OKX fallback: keep exchange identity and use its own spot and swap flow.
const OK='https://www.okx.com/api/v5';
const OKDOC='https://www.okx.com/docs-v5/en/';
export const okxSource=asset=>'OKX '+asset+'-USDT-SWAP';
export function parseOkxPositioning(asset,raw,now){
  const instId=asset+'-USDT-SWAP',cutoff=Math.floor(now/H)*H;
  const series=(rows,parse)=>{
    const map=new Map();for(const a of Array.isArray(rows)?rows:[]){
      if(!Array.isArray(a))continue;const t=n(a[0]),v=parse(a);
      if(t===null||t%H||t>cutoff||v===null)continue;if(map.has(t))return new Map();map.set(t,v);
    }return map;
  };
  const oi=series(raw.oi,x=>n(x[2])>0?n(x[2]):null);
  const ratio=x=>{const r=n(x[1]);return r!==null&&r>=0?r/(1+r):null;};
  const accounts=series(raw.accounts,ratio),top=series(raw.top,ratio);
  // Match a single timestamp across OI and accounts; no forward-fill.
  const t=[cutoff,cutoff-H].find(t=>oi.has(t)&&accounts.has(t))??[cutoff,cutoff-H].find(t=>oi.has(t));
  const a=t??[cutoff,cutoff-H].find(t=>accounts.has(t));
  const change=h=>t!==undefined&&oi.has(t-h*H)?(oi.get(t)/oi.get(t-h*H)-1)*100:null;
  const p=raw.funding?.[0],hist=(Array.isArray(raw.history)?raw.history:[]).filter(x=>x.instId===instId&&n(x.fundingTime)>0&&n(x.fundingTime)<=now&&n(x.realizedRate)!==null).sort((a,b)=>Number(a.fundingTime)-Number(b.fundingTime));
  const last=hist.at(-1),due=n(p?.fundingTime),prev=n(last?.fundingTime),rawRate=n(p?.fundingRate),ts=n(p?.ts);
  const hours=due!==null&&prev!==null?normHours(due-prev):null,normalized=[];
  const unique=new Set(hist.map(x=>Math.round(Number(x.fundingTime)/60000))).size===hist.length;
  if(unique)for(let i=1;i<hist.length;i++){const x=hist[i],h=normHours(Number(x.fundingTime)-Number(hist[i-1].fundingTime));if(h&&Number(x.fundingTime)>=now-7*24*H)normalized.push(Number(x.realizedRate)*100*8/h);}
  const funding=unique&&p?.instId===instId&&ts!==null&&ts<=now+120000&&now-ts<=5*60000&&due>now&&hours&&rawRate!==null&&Math.abs(Number(p.prevFundingTime??prev)-prev)<60000?{ratePct:rawRate*100,intervalHours:hours,normalized8h:rawRate*100*8/hours,at:iso(ts),nextAt:iso(due),baselineCount:normalized.length,baselineP10:normalized.length>=12?q(normalized,.1):null,baselineP90:normalized.length>=12?q(normalized,.9):null}:null;
  const taker=(rows,source)=>{
    const m=series(rows,x=>{const s=n(x[1]),b=n(x[2]);return s!==null&&b!==null&&s>=0&&b>=0?{s,b}:null;});
    const xs=Array.from({length:4},(_,i)=>m.get(cutoff-(4-i)*H));if(!xs.every(Boolean))return null;
    const buy=xs.reduce((s,x)=>s+x.b,0),sell=xs.reduce((s,x)=>s+x.s,0);if(!(buy+sell>0))return null;
    return {source,volume:buy+sell,buyShare:buy/(buy+sell),delta:buy-sell,unit:asset,hours:4,startAt:iso(cutoff-4*H),endAt:iso(cutoff)};
  };
  return {version:1,asset,source:okxSource(asset),collectedAt:iso(now),oi:t!==undefined?{quantity:oi.get(t),at:iso(t),change4h:change(4),change24h:change(24),unit:asset}:null,
    accounts:a!==undefined&&accounts.has(a)?{longShare:accounts.get(a),at:iso(a)}:null,topPositions:a!==undefined&&top.has(a)?{longShare:top.get(a),at:iso(a)}:null,funding,
    spotFlow4h:taker(raw.spot,'OKX '+asset+' spot (all pairs)'),futuresFlow4h:taker(raw.futures,okxSource(asset))};
}
async function okxPositioningAgent(asset,diag,now,fetcher){
  const id='?instId='+asset+'-USDT-SWAP',period=id+'&period=1H&limit=26';
  const get=(name,path)=>attempt(asset+' OKX positioning · '+name,OKDOC,async()=>{const x=await fetcher(OK+path);if(String(x?.code)!=='0'||!Array.isArray(x.data)||!x.data.length)throw new Error('OKX: brak poprawnych danych');return x.data;},diag);
  const [oi,accounts,top,history,funding,spot,futures]=await Promise.all([
    get('OI history','/rubik/stat/contracts/open-interest-history'+period),
    get('Long/short accounts','/rubik/stat/contracts/long-short-account-ratio-contract'+period),
    get('Top positions','/rubik/stat/contracts/long-short-position-ratio-contract-top-trader'+period),
    get('Funding history','/public/funding-rate-history'+id+'&limit=100'),
    get('Funding','/public/funding-rate'+id),
    get('Spot taker flow','/rubik/stat/taker-volume?ccy='+asset+'&instType=SPOT&period=1H'),
    get('Swap taker flow','/rubik/stat/taker-volume-contract'+id+'&period=1H&limit=6&unit=0')
  ]);
  return parseOkxPositioning(asset,{oi,accounts,top,history,funding,spot,futures},now);
}

// OKX is the regular positioning source; Binance futures is only a fallback.
// Maintain the legacy source-specific rules (and historical comparability checks).
export async function primaryPositioningAgent(asset,diag,now=Date.now(),fetcher=fetchData){
  if(!['BTC','ETH'].includes(asset))return null;
  const okx=await okxPositioningAgent(asset,diag,now,fetcher);
  if(okx.oi?.change4h!=null&&okx.accounts&&okx.funding?.baselineCount>=12&&okx.spotFlow4h&&okx.futuresFlow4h)return okx;
  return positioningAgent(asset,diag,now,fetcher,okx);
}
