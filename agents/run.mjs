import {marketAgent} from './market.mjs';
import {primaryPositioningAgent} from './positioning.mjs';
import {bybitPositioningAgent} from './bybit.mjs';
import {ethAgent,comparisonBtc} from './eth.mjs';
import {comparePair} from '../core/smt.mjs';
import config from '../config.json' with {type:'json'};
import {derivativesAgent} from './derivatives.mjs';
import {sentimentAgent,etfAgent} from './context.mjs';
import {newsAgent} from './news.mjs';
import {iso,safeError} from './common.mjs';
import {writeFile} from 'node:fs/promises';
const VERSION='1.8.5';
export async function collect({now=Date.now(),key=process.env.COINGLASS_API_KEY||'',runId=process.env.GITHUB_RUN_ID?process.env.GITHUB_RUN_ID+'-'+(process.env.GITHUB_RUN_ATTEMPT||'1'):'manual-'+Date.now(),revision=process.env.GITHUB_SHA||'local'}={}){
  const diagnostics=[];
  const job=async(name,fn)=>{try{return await fn();}catch(e){diagnostics.push({name,status:'error',error:safeError(e),at:iso(Date.now())});return null;}};
  const marketJob=job('Market Agent',()=>marketAgent(diagnostics,now));
  const pairJob=marketJob.then(async m=>{const [eth,btc]=await Promise.all([job('ETH Agent',()=>ethAgent(diagnostics,now,m)),job('SMT BTC source',()=>comparisonBtc(m,diagnostics,now))]);return {eth,btc,smt:await job('SMT Agent',()=>comparePair(btc,eth,now,config))};});
  const [market,derivatives,sentiment,etf,news,pair,btcPositioning,ethPositioning,btcBybit,ethBybit]=await Promise.all([
    marketJob,
    job('Derivatives Agent',()=>derivativesAgent(diagnostics,now,key)),
    job('Sentiment Agent',()=>sentimentAgent(diagnostics)),
    job('Capital Agent',()=>etfAgent(diagnostics,now,key)),
    job('News Agent',()=>newsAgent(diagnostics,now)),
    pairJob,
    job('BTC Positioning Agent',()=>primaryPositioningAgent('BTC',diagnostics,now)),
    job('ETH Positioning Agent',()=>primaryPositioningAgent('ETH',diagnostics,now)),
    job('BTC Bybit Agent',()=>bybitPositioningAgent('BTC',diagnostics,now)),
    job('ETH Bybit Agent',()=>bybitPositioningAgent('ETH',diagnostics,now))
  ]);
  return {schema:1,version:VERSION,revision,runId,observedAt:iso(Date.now()),startedAt:iso(now),market:pair.btc||market,derivatives,sentiment,etf,news,eth:pair.eth,smt:pair.smt,positioning:{BTC:btcPositioning,ETH:ethPositioning},bybit:{BTC:btcBybit,ETH:ethBybit},diagnostics:diagnostics.sort((a,b)=>a.name.localeCompare(b.name))};
}
async function main(){
  const data=await collect();
  console.log('Market:',data.market?.source||'UNAVAILABLE',';',data.diagnostics.map(d=>d.name+':'+d.status).join(' | '));
  if(process.argv.includes('--dry-run')){
    await writeFile('snapshot.local.json',JSON.stringify(data,null,2));console.log('Saved snapshot.local.json (not sent).');return;
  }
  const url=process.env.PANEL_URL,token=process.env.INGEST_TOKEN;
  if(!url||!token)throw new Error('Set PANEL_URL and INGEST_TOKEN, or use --dry-run');
  const endpoint=new URL('/api/ingest',url);
  if(endpoint.protocol!=='https:'&&endpoint.hostname!=='localhost'&&endpoint.hostname!=='127.0.0.1')throw new Error('PANEL_URL must use HTTPS');
  let error;
  for(let i=0;i<3;i++){
    try {const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+token},body:JSON.stringify(data),signal:AbortSignal.timeout(25000),redirect:'error'});if(response.ok){console.log('Ingest:',await response.text());return;}if(response.status<500)throw Object.assign(new Error('Ingest HTTP '+response.status),{permanent:true});error=new Error('Ingest HTTP '+response.status);}
    catch(e){if(e.permanent)throw e;error=e;}await new Promise(r=>setTimeout(r,1500*(i+1)));
  }
  throw error;
}
if(import.meta.url===new URL(process.argv[1]||'', 'file:').href)main().catch(e=>{console.error(safeError(e));process.exitCode=1;});
