import {n,pct,iso,fetchData,attempt} from './common.mjs';
import {binanceCandles,flow,priceMetrics} from './market.mjs';
import {pairVenue} from '../core/smt.mjs';
const BN='https://data-api.binance.vision/api/v3', CB='https://api.exchange.coinbase.com/products/ETH-USD', OK='https://www.okx.com/api/v5';
const BN_DOC='https://developers.binance.com/en/docs/products/spot/rest-api',CB_DOC='https://docs.cdp.coinbase.com/exchange/reference/exchangerestapi_getproductcandles',OK_DOC='https://www.okx.com/docs-v5/en/';
const candleFields=({time,open,high,low,close})=>({time,open,high,low,close});
export function coinbaseCandles(rows,now){
  return (Array.isArray(rows)?rows:[]).map(x=>({time:Number(x[0])*1000,low:n(x[1]),high:n(x[2]),open:n(x[3]),close:n(x[4])})).filter(x=>x.time+3600000<=now&&[x.low,x.high,x.open,x.close].every(v=>v>0)).sort((a,b)=>a.time-b.time);
}
export function okxCandles(rows,now){
  return (Array.isArray(rows)?rows:[]).filter(x=>String(x[8])==='1'&&Number(x[0])+3600000<=now).map(x=>({time:Number(x[0]),open:n(x[1]),high:n(x[2]),low:n(x[3]),close:n(x[4])})).filter(x=>[x.low,x.high,x.open,x.close].every(v=>v>0)).sort((a,b)=>a.time-b.time);
}
const fresh=(price,stamp,now)=>price>0&&Number.isFinite(stamp)&&Math.abs(now-stamp)<=20*60000;
function wrap(source,currency,price,time,change24h,c,extra={}){
  return {source,currency,price,priceAt:iso(time),change24h,...priceMetrics(price,c,[]),...extra,candles:c.slice(-48).map(candleFields)};
}
export async function ethAgent(diagnostics,now=Date.now(),btc=null,fetcher=fetchData){
  const preferred=pairVenue(btc),venues=preferred?[preferred,...['Binance','Coinbase','OKX'].filter(x=>x!==preferred)]:['Binance','Coinbase','OKX'];
  for(const venue of venues){
    if(venue==='Binance'){
      const [t,c]=await Promise.all([
        attempt('Binance ETH ticker',BN_DOC,async()=>{const x=await fetcher(BN+'/ticker/24hr?symbol=ETHUSDT');if(!fresh(n(x.lastPrice),n(x.closeTime),now))throw new Error('Brak świeżego kursu ETH');return x;},diagnostics),
        attempt('Binance ETH 1h',BN_DOC,async()=>{const c=binanceCandles(await fetcher(BN+'/klines?symbol=ETHUSDT&interval=1h&limit=55'),now);if(!c.length)throw new Error('Brak świec ETH');return c;},diagnostics)
      ]);
      if(t)return wrap('Binance ETH/USDT','USDT',n(t.lastPrice),n(t.closeTime),n(t.priceChangePercent),c||[],{volume24h:n(t.quoteVolume),flow4h:flow(c||[],4)});
    }else if(venue==='Coinbase'){
      const [t,c,stats]=await Promise.all([
        attempt('Coinbase ETH ticker',CB_DOC,async()=>{const x=await fetcher(CB+'/ticker');if(!fresh(n(x.price),Date.parse(x.time),now))throw new Error('Brak świeżego kursu ETH');return x;},diagnostics),
        attempt('Coinbase ETH 1h',CB_DOC,async()=>{const c=coinbaseCandles(await fetcher(CB+'/candles?granularity=3600'),now);if(!c.length)throw new Error('Brak świec ETH');return c;},diagnostics),
        attempt('Coinbase ETH 24h',CB_DOC,()=>fetcher(CB+'/stats'),diagnostics)
      ]);
      if(t)return wrap('Coinbase ETH/USD (fallback)','USD',n(t.price),Date.parse(t.time),pct(n(t.price),n(stats?.open)),c||[]);
    }else if(venue==='OKX'){
      const [t,c]=await Promise.all([
        attempt('OKX ETH ticker',OK_DOC,async()=>{const x=(await fetcher(OK+'/market/ticker?instId=ETH-USDT')).data?.[0];if(!fresh(n(x?.last),n(x?.ts),now))throw new Error('Brak świeżego kursu ETH');return x;},diagnostics),
        attempt('OKX ETH 1h',OK_DOC,async()=>{const c=okxCandles((await fetcher(OK+'/market/candles?instId=ETH-USDT&bar=1H&limit=55')).data,now);if(!c.length)throw new Error('Brak świec ETH');return c;},diagnostics)
      ]);
      if(t)return wrap('OKX ETH/USDT (fallback)','USDT',n(t.last),n(t.ts),pct(n(t.last),n(t.open24h)),c||[],{volume24h:n(t.volCcy24h)});
    }
  }
  return null;
}
// BTC fallback originally only queried a ticker. Fetch matching history for SMT without changing BTC strategy metrics.
export async function comparisonBtc(btc,diag,now=Date.now(),fetcher=fetchData){
  if(pairVenue(btc)!=='OKX'||btc?.candles?.length)return btc;
  const c=await attempt('OKX BTC 1h (SMT)',OK_DOC,async()=>{const c=okxCandles((await fetcher(OK+'/market/candles?instId=BTC-USDT&bar=1H&limit=55')).data,now);if(!c.length)throw new Error('Brak świec BTC');return c;},diag);
  return {...btc,candles:c||[]};
}
