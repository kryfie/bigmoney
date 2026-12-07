import {parseCandles,parseOKX,parseGate,marketFrame} from '../core/intraday.mjs';
const requestJSON=async (url,request)=>{
  // No auth headers or redirects. Requests are restricted to constant public URLs.
  const r=await request(url,{redirect:'manual',signal:AbortSignal.timeout(6500),headers:{Accept:'application/json'}});
  if(!r.ok)throw Error('HTTP '+r.status);
  return r.json();
};
async function source(name,urls,parse,now,request){
  const errors=[];
  for(const url of urls){
    try{
      const data=parse(await requestJSON(url,request),now);
      if(!data.length)throw Error('Brak prawidłowych rekordów');
      return {data,diagnostic:{name,status:'ok',endpoint:new URL(url).hostname,at:data.at(-1).t}};
    }catch(e){errors.push(String(e?.message||e).slice(0,100));}
  }
  return {data:[],diagnostic:{name,status:'error',error:errors.join('; ').slice(0,200),at:null}};
}
export async function collectIntraday(asset,{now=Date.now(),request=fetch,getNow=()=>now}={}){
  if(!['BTC','ETH'].includes(asset))throw Error('Bad asset');
  const symbol=asset+'USDT',inst=asset+'-USDT-SWAP';
  const k='/api/v3/klines?symbol='+symbol+'&interval=1m&limit=360';
  const period='?instId='+inst+'&period=5m&limit=40';
  const ok='https://www.okx.com/api/v5/rubik/stat/contracts/';
  const tasks=[
    ['spot','Binance spot',['https://data-api.binance.vision'+k,'https://api.binance.com'+k],parseCandles],
    ['futures','Binance USD-M',['https://fapi.binance.com/fapi/v1/klines?symbol='+symbol+'&interval=1m&limit=120'],parseCandles],
    ['gate','Gate kontrakt 1m',['https://api.gateio.ws/api/v4/futures/usdt/contract_stats?contract='+asset+'_USDT&interval=1m&limit=60'],parseGate],
    ['okxOI','OKX OI 5m',[ok+'open-interest-history'+period],parseOKX],
    ['okxAccounts','OKX konta 5m',[ok+'long-short-account-ratio-contract'+period],parseOKX]
  ];
  // Five simultaneous requests per asset, within CF's six-connection limit.
  const rows=await Promise.all(tasks.map(async ([key,name,urls,parse])=>[key,await source(name,urls,parse,now,request)]));
  const sources=Object.fromEntries(rows.map(([k,v])=>[k,v.diagnostic]));
  const data=Object.fromEntries(rows.map(([k,v])=>[k,v.data]));
  return marketFrame({...data,sources},getNow());
}
