// Fixed upstream allowlist. Browser parses the large daily CSV outside the Worker.
export async function series(url) {
  const symbol=url.searchParams.get('asset'), page=url.searchParams.get('page')
  if(!['BTC','ETH'].includes(symbol)||!['api','chain','0','1','2','3'].includes(page))
    return new Response('Bad parameters',{status:400})
  const day=86400000, end=Math.floor(Date.now()/day)*day-1-Number(page)*1000*day
  const chain=page==='chain'
  const upstream=page==='api'?'https://community-api.coinmetrics.io/v4/timeseries/asset-metrics?assets='+symbol.toLowerCase()+'&metrics=PriceUSD,CapMrktCurUSD,CapMVRVCur,SplyCur,FeeTotNtv,TxCnt&frequency=1d&page_size=10000':chain?'https://raw.githubusercontent.com/coinmetrics/data/master/csv/'+symbol.toLowerCase()+'.csv':
    'https://data-api.binance.vision/api/v3/klines?interval=1d&limit=1000&symbol='+symbol+'USDT&endTime='+end
  const r=await fetch(upstream,{signal:AbortSignal.timeout(26000),cf:{cacheTtl:1800,cacheEverything:true}})
  return new Response(r.ok?r.body:'Unavailable',{status:r.ok?200:502,headers:{
    'Content-Type':chain?'text/plain':'application/json','Cache-Control':'private, max-age=600','X-Content-Type-Options':'nosniff'}})
}
