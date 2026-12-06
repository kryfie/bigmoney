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
export async function positioningAgent(asset,diag,now=Date.now(),fetcher=fetchData){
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
  return parsePositioning(asset,{oi,accounts,top,history,premium,candles},now);
}
