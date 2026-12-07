import {RULES,parseOKXCandles,parseOKXFlow,parseOKX,parseGate,marketFrame} from '../core/intraday.mjs';
const requestJSON=async (url,request)=>{
  // No auth headers or redirects. Requests are restricted to constant public URLs.
  const r=await request(url,{redirect:'manual',signal:AbortSignal.timeout(6500),headers:{Accept:'application/json'}});
  if(!r.ok)throw Error('HTTP '+r.status);
  const raw=await r.json();
  if(raw?.code!==undefined&&raw.code!=='0')throw Error('API '+String(raw.code).slice(0,20));
  return raw;
};
async function source(name,url,parse,now,request,maxAgeMs){
  const endpoint=new URL(url).hostname;
  try{
    const data=parse(await requestJSON(url,request),now);
    if(!data.length)throw Error('Brak prawidłowych rekordów');
    return {data,diagnostic:{name,status:'ok',endpoint,at:data.at(-1).t,maxAgeMs}};
  }catch(e){return {data:[],diagnostic:{name,status:'error',endpoint,error:String(e?.message||e).slice(0,200),at:null,maxAgeMs}};}
}
export async function collectIntraday(asset,{now=Date.now(),request=fetch,getNow=()=>now}={}){
  if(!['BTC','ETH'].includes(asset))throw Error('Bad asset');
  const inst=asset+'-USDT-SWAP',priceSource='OKX '+inst,spotFlowSource='OKX spot ('+asset+' · wszystkie pary)',futuresFlowSource=priceSource;
  const period='?instId='+inst+'&period=5m&limit=40';
  const base='https://www.okx.com/api/v5/',rubik=base+'rubik/stat/',ok=rubik+'contracts/';
  const tasks=[
    ['priceCandles',priceSource+' · M1',base+'market/candles?instId='+inst+'&bar=1m&limit=300',parseOKXCandles,RULES.maxSpotAgeMs],
    ['spotFlow',spotFlowSource+' · 5m',rubik+'taker-volume?ccy='+asset+'&instType=SPOT&period=5m',parseOKXFlow,RULES.maxFlowAgeMs],
    ['futuresFlow',futuresFlowSource+' · flow 5m',rubik+'taker-volume-contract?instId='+inst+'&period=5m&limit=10&unit=0',parseOKXFlow,RULES.maxFlowAgeMs],
    ['gate','Gate kontrakt 1m','https://api.gateio.ws/api/v4/futures/usdt/contract_stats?contract='+asset+'_USDT&interval=1m&limit=60',parseGate,RULES.maxGateAgeMs],
    ['okxOI','OKX OI 5m',ok+'open-interest-history'+period,parseOKX,RULES.maxOkxAgeMs],
    ['okxAccounts','OKX konta 5m',ok+'long-short-account-ratio-contract'+period,parseOKX,RULES.maxOkxAgeMs]
  ];
  // Six simultaneous requests per asset, within CF's six-connection limit.
  const rows=await Promise.all(tasks.map(async ([key,name,url,parse,maxAgeMs])=>[key,await source(name,url,parse,now,request,maxAgeMs)]));
  const sources=Object.fromEntries(rows.map(([k,v])=>[k,v.diagnostic]));
  const data=Object.fromEntries(rows.map(([k,v])=>[k,v.data]));
  return marketFrame({...data,sources,priceSource,spotFlowSource,futuresFlowSource},getNow());
}
