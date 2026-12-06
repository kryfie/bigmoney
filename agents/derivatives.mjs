import {n,fetchData,attempt,iso,sum} from './common.mjs';
import {binanceCandles,flow} from './market.mjs';
const BN='https://fapi.binance.com', OK='https://www.okx.com/api/v5', CG='https://open-api-v4.coinglass.com';
export async function cgFetch(path,key){let x=await fetchData(CG+path,{headers:{'CG-API-KEY':key}});if(String(x.code)!=='0')throw new Error('CoinGlass API code '+String(x.code).slice(0,20));return x.data;}
export function parseMap(x,price){
  const markets=Array.isArray(x?.data)?x.data:[],modelPrice=n(x?.last_price)||price;
  if(!(modelPrice>0))return null;
  const result=[];
  for(const market of markets){
    const levels=[];
    for(const [p,points] of Object.entries(market.liqMapV2||{})){
      if(!(n(p)>0)||!Array.isArray(points))continue;
      for(const row of points){if(Array.isArray(row)&&n(row[0])>0&&n(row[1])>0&&Math.abs(n(row[0])/modelPrice-1)<=.20)levels.push({price:n(row[0]),intensity:n(row[1]),market:market.instrument?.exName||'nieznany',side:n(row[0])>modelPrice?'above':'below'});}
    }
    result.push(...levels.sort((a,b)=>b.intensity-a.intensity).slice(0,3));
  }
  return result.length?{modelPrice,levels:result.sort((a,b)=>b.intensity-a.intensity).slice(0,12)}:null;
}
export async function derivativesAgent(diagnostics,now=Date.now(),key=''){
  const [bnTicker,bnFunding,bnOI,bnHour]=await Promise.all([
    attempt('Binance Futures ticker','https://developers.binance.com/docs/derivatives/usds-margined-futures/market-data/rest-api/24hr-Ticker-Price-Change-Statistics',()=>fetchData(BN+'/fapi/v1/ticker/24hr?symbol=BTCUSDT'),diagnostics),
    attempt('Binance Futures funding','https://developers.binance.com/docs/derivatives/usds-margined-futures/market-data/rest-api/Mark-Price',()=>fetchData(BN+'/fapi/v1/premiumIndex?symbol=BTCUSDT'),diagnostics),
    attempt('Binance Futures OI','https://developers.binance.com/docs/derivatives/usds-margined-futures/market-data/rest-api/Open-Interest',()=>fetchData(BN+'/fapi/v1/openInterest?symbol=BTCUSDT'),diagnostics),
    attempt('Binance Futures 1h CVD','https://developers.binance.com/docs/derivatives/usds-margined-futures/market-data/rest-api/Kline-Candlestick-Data',async()=>binanceCandles(await fetchData(BN+'/fapi/v1/klines?symbol=BTCUSDT&interval=1h&limit=26'),now),diagnostics)
  ]);
  let venue=null;
  if(n(bnTicker?.lastPrice)>0&&n(bnOI?.openInterest)!==null&&n(bnFunding?.lastFundingRate)!==null){
    venue={source:'Binance BTCUSDT perpetual',fundingPct:n(bnFunding.lastFundingRate)*100,oiBtc:n(bnOI.openInterest),oiUsd:n(bnOI.openInterest)*n(bnTicker.lastPrice),volume24h:n(bnTicker.quoteVolume),flow4h:flow(bnHour||[],4),flow24h:flow(bnHour||[],24)};
  } else {
    const [t,f,o]=await Promise.all([
      attempt('OKX Swap ticker','https://www.okx.com/docs-v5/en/',()=>fetchData(OK+'/market/ticker?instId=BTC-USDT-SWAP'),diagnostics),
      attempt('OKX Swap funding','https://www.okx.com/docs-v5/en/',()=>fetchData(OK+'/public/funding-rate?instId=BTC-USDT-SWAP'),diagnostics),
      attempt('OKX Swap OI','https://www.okx.com/docs-v5/en/',()=>fetchData(OK+'/public/open-interest?instType=SWAP&instId=BTC-USDT-SWAP'),diagnostics)
    ]);
    const tt=t?.data?.[0],ff=f?.data?.[0],oo=o?.data?.[0];
    if(n(tt?.last)>0&&n(oo?.oiCcy)!==null&&n(ff?.fundingRate)!==null)venue={source:'OKX BTC-USDT-SWAP (fallback)',fundingPct:n(ff.fundingRate)*100,oiBtc:n(oo.oiCcy),oiUsd:n(oo.oiUsd),volume24h:null,flow4h:null,flow24h:null};
  }
  let aggregate=null,map=null;
  if(key){
    const [c,m]=await Promise.all([
      attempt('CoinGlass agregat Futures','https://docs.coinglass.com/reference/coins-markets',async()=>{const x=await cgFetch('/api/futures/coins-markets',key);const btc=x.find(y=>y.symbol==='BTC');if(!btc)throw new Error('Brak BTC');return btc;},diagnostics),
      attempt('CoinGlass mapa likwidacji','https://docs.coinglass.com/reference/liquidation-aggregated-map',async()=>{const x=await cgFetch('/api/futures/liquidation/aggregated-map?symbol=BTC&range=1d',key);return parseMap(x);},diagnostics)
    ]);
    if(c)aggregate={source:'CoinGlass – wiele giełd',oiBtc:n(c.open_interest_quantity),oiUsd:n(c.open_interest_usd),fundingPct:n(c.avg_funding_rate_by_oi),liquidations1h:n(c.liquidation_usd_1h),liquidations4h:n(c.liquidation_usd_4h),liquidations24h:n(c.liquidation_usd_24h),long24h:n(c.long_liquidation_usd_24h),short24h:n(c.short_liquidation_usd_24h),volume24h:n(c.long_volume_usd_24h)!==null&&n(c.short_volume_usd_24h)!==null?n(c.long_volume_usd_24h)+n(c.short_volume_usd_24h):null};
    map=m;
  } else diagnostics.push({name:'CoinGlass agregaty i mapa',status:'optional',url:'https://docs.coinglass.com/reference/endpoint-overview',error:'Brak opcjonalnego COINGLASS_API_KEY; nie są szacowane fikcyjne likwidacje.',at:iso(now)});
  return {venue,aggregate,map};
}
