import {MIN,RULES,parseOKXCandles,parseOKXFlow,parseOKX,parseGate,marketFrame} from '../core/intraday.mjs';
function retryAfter(value,now){
  if(!value)return 0;
  const n=Number(value);
  return Number.isFinite(n)&&n>=0?n*1000:Math.max(0,Date.parse(value)-now)||0;
}
const requestJSON=async (url,request,now)=>{
  // No auth headers or redirects. Requests are restricted to constant public URLs.
  const r=await request(url,{redirect:'manual',signal:AbortSignal.timeout(6500),headers:{Accept:'application/json'}});
  if(!r.ok)throw Object.assign(Error('HTTP '+r.status),{limited:r.status===429,retryMs:retryAfter(r.headers.get('Retry-After'),now)});
  const raw=await r.json();
  if(raw?.code!==undefined&&raw.code!=='0')throw Object.assign(Error('API '+String(raw.code).slice(0,20)),{limited:raw.code==='50011'});
  return raw;
};
function merge(old,fresh,limit,now){
  // Independent upstream caches may return older data; never roll back the latest confirmed timestamp.
  return [...new Map([...old,...fresh].filter(x=>x.t<=now).map(x=>[x.t,x])).values()].sort((a,b)=>a.t-b.t).slice(-limit);
}
async function source(task,now,request,cache,limits){
  const {key,name,parse,maxAgeMs,step,limit}=task;
  const previous=cache[key]?.rows||[],target=Math.floor(now/step)*step;
  const latest=previous.at(-1)?.t??null;
  const endpoint=new URL(task.url).hostname,scope=new URL(task.url).origin+new URL(task.url).pathname;
  const result=(data,status,extra={})=>({data,diagnostic:{name,status,endpoint,at:data.at(-1)?.t??null,maxAgeMs,...extra}});
  if(latest!==null&&latest>=target)return result(previous,'cached');
  const hold=limits[scope];
  if(hold?.until>now)return result(previous,'limited',{error:hold.error,retryAt:hold.until});
  let url=task.url;
  if(key==='priceCandles'&&previous.length>=240&&latest>=target-8*MIN&&previous.slice(-90).every((x,i,a)=>!i||x.t-a[i-1].t===MIN))url=url.replace('limit=300','limit=12');
  try{
    const fresh=parse(await requestJSON(url,request,now),now);
    if(!fresh.length)throw Error('Brak prawidłowych rekordów');
    const data=merge(previous,fresh,limit,now);
    cache[key]={rows:data};
    delete limits[scope];
    return result(data,'ok');
  }catch(e){
    const error=String(e?.message||e).slice(0,200);
    if(e?.limited){
      const failures=(hold?.failures||0)+1;
      const delay=Math.max(Number(e.retryMs)||0,Math.min(15*MIN,MIN*2**Math.min(failures-1,4)));
      limits[scope]={until:now+delay,failures,error};
      return result(previous,'limited',{error,retryAt:now+delay});
    }
    return result(previous,'error',{error});
  }
}
export async function collectIntraday(asset,{now=Date.now(),request=fetch,getNow=()=>now,cache={},limits={}}={}){
  if(!['BTC','ETH'].includes(asset))throw Error('Bad asset');
  const inst=asset+'-USDT-SWAP',priceSource='OKX '+inst,spotFlowSource='OKX spot ('+asset+' · wszystkie pary)',futuresFlowSource=priceSource;
  const period='?instId='+inst+'&period=5m&limit=40';
  const base='https://www.okx.com/api/v5/',rubik=base+'rubik/stat/',ok=rubik+'contracts/';
  const tasks=[
    ['priceCandles',priceSource+' · M1',base+'market/candles?instId='+inst+'&bar=1m&limit=300',parseOKXCandles,RULES.maxSpotAgeMs,MIN,300],
    ['spotFlow',spotFlowSource+' · 5m',rubik+'taker-volume?ccy='+asset+'&instType=SPOT&period=5m',parseOKXFlow,RULES.maxFlowAgeMs,5*MIN,24],
    ['futuresFlow',futuresFlowSource+' · flow 5m',rubik+'taker-volume-contract?instId='+inst+'&period=5m&limit=10&unit=0',parseOKXFlow,RULES.maxFlowAgeMs,5*MIN,24],
    ['gate','Gate kontrakt 1m','https://api.gateio.ws/api/v4/futures/usdt/contract_stats?contract='+asset+'_USDT&interval=1m&limit=60',parseGate,RULES.maxGateAgeMs,MIN,60],
    ['okxOI','OKX OI 5m',ok+'open-interest-history'+period,parseOKX,RULES.maxOkxAgeMs,5*MIN,40],
    ['okxAccounts','OKX konta 5m',ok+'long-short-account-ratio-contract'+period,parseOKX,RULES.maxOkxAgeMs,5*MIN,40]
  ].map(([key,name,url,parse,maxAgeMs,step,limit])=>({key,name,url,parse,maxAgeMs,step,limit}));
  // Reuse completed five-minute buckets. At most six connections, then pace other asset.
  const rows=await Promise.all(tasks.map(async task=>[task.key,await source(task,now,request,cache,limits)]));
  const sources=Object.fromEntries(rows.map(([k,v])=>[k,v.diagnostic]));
  const data=Object.fromEntries(rows.map(([k,v])=>[k,v.data]));
  const frame=marketFrame({...data,sources,priceSource,spotFlowSource,futuresFlowSource},getNow());
  // A quoted historical candle remains visible, but a failed price poll cannot confirm a setup.
  if(!['ok','cached'].includes(sources.priceCandles.status)){frame.ready=false;frame.spotFresh=false;}
  return frame;
}
