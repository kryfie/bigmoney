import {n,sum,pct,iso,fetchData,attempt} from './common.mjs';
const BN='https://data-api.binance.vision/api/v3', CB='https://api.exchange.coinbase.com/products/BTC-USD', OK='https://www.okx.com/api/v5';
export function binanceCandles(rows, now=Date.now()){
  return rows.filter(x=>n(x[6])!==null&&Number(x[6])<now).map(x=>({time:Number(x[0]),open:n(x[1]),high:n(x[2]),low:n(x[3]),close:n(x[4]),quote:n(x[7]),buyQuote:n(x[10])})).filter(x=>[x.open,x.high,x.low,x.close].every(v=>v>0)).sort((a,b)=>a.time-b.time);
}
export function flow(candles,count){
  const c=candles.slice(-count); if(c.length<count||c.some(x=>x.quote===null||x.buyQuote===null||x.quote<0||x.buyQuote<0||x.buyQuote>x.quote))return null;
  if(c.some((x,i)=>i>0&&x.time-c[i-1].time!==3600000))return null;
  const volume=sum(c.map(x=>x.quote)),buy=sum(c.map(x=>x.buyQuote));
  return volume>0?{volume,buyShare:buy/volume,delta:2*buy-volume,unit:'USDT',hours:count,startAt:iso(c[0].time),endAt:iso(c.at(-1).time+3600000)}:null;
}
export function priceMetrics(price,candles,days){
  const last4=candles.slice(-4),last24=candles.slice(-24),prev24=candles.slice(-48,-24);
  const complete4=last4.length===4&&last4.every((x,i)=>i===0||x.time-last4[i-1].time===3600000);
  const low=xs=>xs.length?Math.min(...xs.map(x=>x.low)):null,high=xs=>xs.length?Math.max(...xs.map(x=>x.high)):null;
  return {change4h:complete4?pct(last4.at(-1).close,last4[0].open):null,
    sma4:complete4?sum(last4.map(x=>x.close))/4:null,low4h:low(last4), high24h:high(last24),low24h:low(last24),
    previous24hHigh:prev24.length===24?high(prev24):null,previous24hLow:prev24.length===24?low(prev24):null,
    weekHigh:days.length>=7?high(days.slice(-7)):null,weekLow:days.length>=7?low(days.slice(-7)):null,
    change7d:days.length>=7?pct(days.at(-1).close,days.at(-7).open):null, candleEndAt:candles.length?iso(candles.at(-1).time+3600000):null};
}
export function bookMetrics(bids,asks,price){
  if(!(price>0)||!Array.isArray(bids)||!Array.isArray(asks)||!bids.length||!asks.length)return null;
  const rows=(xs,side)=>xs.map(x=>({price:n(x[0]),size:n(x[1]),side})).filter(x=>x.price>0&&x.size>0&&Math.abs(x.price/price-1)<=.01).map(x=>({...x,notional:x.price*x.size}));
  const b=rows(bids,'bid'),a=rows(asks,'ask');
  if(!b.length||!a.length)return null;
  const bidUsd=sum(b.map(x=>x.notional)),askUsd=sum(a.map(x=>x.notional));
  return {bidUsd,askUsd,bidShare:bidUsd/(bidUsd+askUsd),walls:[...b,...a].sort((x,y)=>y.notional-x.notional).slice(0,6),coverage:{lowestBid:n(bids.at(-1)?.[0]),highestAsk:n(asks.at(-1)?.[0])},partial:true};
}
export function okxTaker(rows,count,now){
  const c=(rows||[]).map(x=>({time:n(x[0]),sell:n(x[1]),buy:n(x[2])})).filter(x=>x.time!==null&&x.time+3600000<=now&&x.sell!==null&&x.buy!==null&&x.sell>=0&&x.buy>=0).sort((a,b)=>a.time-b.time).slice(-count);
  if(c.length!==count||c.some((x,i)=>i>0&&x.time-c[i-1].time!==3600000))return null;
  const buy=sum(c.map(x=>x.buy)),sell=sum(c.map(x=>x.sell));
  return buy+sell>0?{volume:buy+sell,buyShare:buy/(buy+sell),delta:buy-sell,unit:'jednostki źródła OKX',source:'OKX Spot BTC (wszystkie pary)',hours:count,startAt:iso(c[0].time),endAt:iso(c.at(-1).time+3600000)}:null;
}
export async function marketAgent(diagnostics, now=Date.now()){
  const ticker=await attempt('Binance Spot ticker','https://developers.binance.com/en/docs/products/spot/rest-api',async()=>{let x=await fetchData(BN+'/ticker/24hr?symbol=BTCUSDT');if(!(n(x.lastPrice)>0)||!(n(x.closeTime)>0)||Math.abs(now-n(x.closeTime))>20*60000)throw new Error('Brak świeżej ceny');return x;},diagnostics);
  if(ticker){
    const [hour,day,book]=await Promise.all([
      attempt('Binance Spot 1h','https://developers.binance.com/en/docs/products/spot/rest-api',async()=>binanceCandles(await fetchData(BN+'/klines?symbol=BTCUSDT&interval=1h&limit=55'),now),diagnostics),
      attempt('Binance Spot 1d','https://developers.binance.com/en/docs/products/spot/rest-api',async()=>binanceCandles(await fetchData(BN+'/klines?symbol=BTCUSDT&interval=1d&limit=10'),now),diagnostics),
      attempt('Binance Spot order book','https://developers.binance.com/en/docs/products/spot/rest-api',()=>fetchData(BN+'/depth?symbol=BTCUSDT&limit=1000'),diagnostics)
    ]);
    const price=n(ticker.lastPrice),c=hour||[],d=day||[];
    return {source:'Binance BTC/USDT',currency:'USDT',price,priceAt:iso(n(ticker.closeTime)),change24h:n(ticker.priceChangePercent),volume24h:n(ticker.quoteVolume),
      ...priceMetrics(price,c,d),flow4h:flow(c,4),flow24h:flow(c,24),book:book?bookMetrics(book.bids,book.asks,price):null,
      candles:c.slice(-48).map(({time,open,high,low,close})=>({time,open,high,low,close}))};
  }
  const fallback=await attempt('Coinbase Spot ticker','https://docs.cdp.coinbase.com/exchange/reference/exchangerestapi_getproductticker',async()=>{const x=await fetchData(CB+'/ticker');if(!(n(x.price)>0)||!Number.isFinite(Date.parse(x.time)))throw new Error('Brak ceny/czasu');return x;},diagnostics);
  if(fallback){
    const [hour,day,book,stats,taker]=await Promise.all([
      attempt('Coinbase 1h','https://docs.cdp.coinbase.com/exchange/reference/exchangerestapi_getproductcandles',()=>fetchData(CB+'/candles?granularity=3600'),diagnostics),
      attempt('Coinbase 1d','https://docs.cdp.coinbase.com/exchange/reference/exchangerestapi_getproductcandles',()=>fetchData(CB+'/candles?granularity=86400'),diagnostics),
      attempt('Coinbase order book','https://docs.cdp.coinbase.com/exchange/reference/exchangerestapi_getproductbook',()=>fetchData(CB+'/book?level=2'),diagnostics),
      attempt('Coinbase 24h stats','https://docs.cdp.coinbase.com/exchange/reference/exchangerestapi_getproductstats',()=>fetchData(CB+'/stats'),diagnostics),
      attempt('OKX Spot taker volume','https://www.okx.com/docs-v5/en/',async()=>{const x=await fetchData(OK+'/rubik/stat/taker-volume?ccy=BTC&instType=SPOT&period=1H');if(!x.data?.length)throw new Error('Brak wolumenu');return x.data;},diagnostics)
    ]);
    const parse=(rows,interval)=>Array.isArray(rows)?rows.map(x=>({time:Number(x[0])*1000,low:n(x[1]),high:n(x[2]),open:n(x[3]),close:n(x[4]),quote:null,buyQuote:null})).filter(x=>x.time+interval<=now&&[x.low,x.high,x.open,x.close].every(v=>v>0)).sort((a,b)=>a.time-b.time):[];
    const price=n(fallback.price),c=parse(hour,3600000),d=parse(day,86400000);
    return {source:'Coinbase BTC/USD (fallback)',currency:'USD',price,priceAt:new Date(fallback.time).toISOString(),change24h:pct(price,n(stats?.open)),volume24h:null,...priceMetrics(price,c,d),flow4h:okxTaker(taker,4,now),flow24h:okxTaker(taker,24,now),book:book?bookMetrics(book.bids,book.asks,price):null,candles:c.slice(-48)};
  }
  const ok=await attempt('OKX Spot ticker','https://www.okx.com/docs-v5/en/',async()=>{const x=await fetchData(OK+'/market/ticker?instId=BTC-USDT');if(!(n(x.data?.[0]?.last)>0))throw new Error('Brak ceny');return x.data[0];},diagnostics);
  return ok?{source:'OKX BTC/USDT (fallback)',currency:'USDT',price:n(ok.last),priceAt:iso(n(ok.ts)),change24h:pct(n(ok.last),n(ok.open24h)),volume24h:n(ok.volCcy24h),flow4h:null,flow24h:null,book:null,candles:[]}:null;
}
