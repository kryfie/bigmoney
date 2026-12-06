import {n,iso,attempt,fetchData} from './common.mjs';
import {binanceCandles,flow} from './market.mjs';
import {coinbaseCandles} from './eth.mjs';
const BN='https://data-api.binance.vision/api/v3',FU='https://fapi.binance.com/fapi/v1',CB='https://api.exchange.coinbase.com/products/';
const SPOT_DOC='https://developers.binance.com/en/docs/products/spot/rest-api',FUT_DOC='https://developers.binance.com/docs/derivatives/usds-margined-futures/market-data/rest-api/24hr-Ticker-Price-Change-Statistics',CB_DOC='https://docs.cdp.coinbase.com/exchange/reference/exchangerestapi_getproductcandles';
const H=3600000;
const fresh=(price,stamp,now)=>price>0&&Number.isFinite(stamp)&&Math.abs(now-stamp)<=5*60000;
export async function fetchTradeMarket(asset,mode,diag,now=Date.now(),fetcher=fetchData){
  if(!['BTC','ETH'].includes(asset)||!['spot','perpetual'].includes(mode))return null;
  const root=mode==='spot'?BN:FU,doc=mode==='spot'?SPOT_DOC:FUT_DOC,symbol=asset+'USDT';
  const [ticker,hour,mark]=await Promise.all([
    attempt('Ocena '+asset+' '+mode+' ticker',doc,async()=>{const x=await fetcher(root+'/ticker/24hr?symbol='+symbol);if(!fresh(n(x.lastPrice),n(x.closeTime),now))throw new Error('Brak świeżego kursu (5 min)');return x;},diag),
    attempt('Ocena '+asset+' '+mode+' świece',doc,async()=>{const c=binanceCandles(await fetcher(root+'/klines?symbol='+symbol+'&interval=1h&limit=55'),now);if(!c.length)throw new Error('Brak zamkniętych świec');return c;},diag),
    mode==='perpetual'?attempt('Ocena '+asset+' mark/funding','https://developers.binance.com/docs/derivatives/usds-margined-futures/market-data/rest-api/Mark-Price',async()=>{const x=await fetcher(FU+'/premiumIndex?symbol='+symbol);if(!fresh(n(x.markPrice),n(x.time),now))throw new Error('Nieaktualny mark price');return x;},diag):null
  ]);
  if(ticker&&hour?.length)return {source:'Binance '+symbol+(mode==='perpetual'?' perpetual':' spot'),mode,currency:'USDT',price:n(ticker.lastPrice),priceAt:iso(n(ticker.closeTime)),change24h:n(ticker.priceChangePercent),candles:hour.slice(-48),flow4h:flow(hour,4),markPrice:n(mark?.markPrice),fundingRate:n(mark?.lastFundingRate),fundingAt:mark?.nextFundingTime?iso(Number(mark.nextFundingTime)):null,asOf:iso(now)};
  if(mode==='perpetual')return null; // No substitute spot or another contract for a futures quote.
  const path=CB+asset+'-USD';
  const [t,c]=await Promise.all([
    attempt('Ocena '+asset+' Coinbase ticker',CB_DOC,async()=>{const x=await fetcher(path+'/ticker');if(!fresh(n(x.price),Date.parse(x.time),now))throw new Error('Brak świeżego kursu');return x;},diag),
    attempt('Ocena '+asset+' Coinbase świece',CB_DOC,async()=>{const x=coinbaseCandles(await fetcher(path+'/candles?granularity=3600'),now);if(!x.length)throw new Error('Brak świec');return x;},diag)
  ]);
  if(t&&c?.length)return {source:'Coinbase '+asset+'/USD spot',mode,currency:'USD',price:n(t.price),priceAt:new Date(t.time).toISOString(),change24h:null,candles:c.slice(-48),flow4h:null,asOf:iso(now)};
  return null;
}
