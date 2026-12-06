import {n,fetchData,attempt,htmlText,iso,sum} from './common.mjs';
import {cgFetch} from './derivatives.mjs';
export async function sentimentAgent(diagnostics){
  return attempt('Alternative.me Fear & Greed','https://alternative.me/crypto/fear-and-greed-index/',async()=>{
    const x=await fetchData('https://api.alternative.me/fng/?limit=8');
    const rows=(x.data||[]).map(r=>({value:n(r.value),label:r.value_classification,date:iso(Number(r.timestamp)*1000)})).filter(r=>r.value!==null&&r.value>=0&&r.value<=100);
    if(!rows.length)throw new Error('Brak indeksu');return {source:'Alternative.me',value:rows[0].value,date:rows[0].date,previous:rows[1]?.value??null,weekAgo:rows[7]?.value??null};
  },diagnostics);
}
export function parseFarside(html){
  const rows=[];const months={jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,oct:10,nov:11,dec:12};
  for(const tr of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)){
    const cells=[...tr[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(m=>htmlText(m[1]));
    if(cells.length<5)continue;
    const d=cells[0].match(/^(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})$/);
    if(!d||!months[d[2].toLowerCase()])continue;
    const end=cells.at(-1).replace(/,/g,'').trim();
    if(!/^\(?-?\d+(?:\.\d+)?\)?$/.test(end))continue;
    const value=Number(end.replace(/[()]/g,''))*(end.startsWith('(')?-1:1);
    const date=d[3]+'-'+String(months[d[2].toLowerCase()]).padStart(2,'0')+'-'+d[1].padStart(2,'0');
    // Do not count open/incomplete sessions when placeholder data are present.
    if(cells.slice(1,-1).some(c=>c==='-'||c==='—'||c===''))continue;
    rows.push({date,flowUsd:value*1e6});
  }
  return [...new Map(rows.map(x=>[x.date,x])).values()].sort((a,b)=>a.date.localeCompare(b.date)).slice(-20);
}
const CRYPTOETF_URL='https://mcp.cryptoetf.today/mcp';
// Published fund-by-fund sessions (not the asset-level series, which includes
// zero-filled weekends/holidays). Never convert an unreported fund to zero.
export function parseCryptoETF(data){
  if(data?.symbol!=='BTC'||!Array.isArray(data.days))throw new Error('Nieprawidłowy format CryptoETF');
  const rows=[];
  for(const d of data.days){
    if(typeof d?.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(d.date)||!Number.isFinite(Date.parse(d.date))||iso(Date.parse(d.date)).slice(0,10)!==d.date||[0,6].includes(new Date(d.date).getUTCDay()))continue;
    if(!Number.isFinite(d.totalUsdM)||!Array.isArray(d.funds)||!d.funds.some(f=>Number.isFinite(f?.netFlowUsdM)))throw new Error('Niepełny format sesji CryptoETF');
    if(new Set(d.funds.map(f=>f?.ticker)).size!==d.funds.length||d.funds.some(f=>!f?.ticker||(f.netFlowUsdM!==null&&!Number.isFinite(f.netFlowUsdM))))throw new Error('Nieprawidłowe dane funduszy CryptoETF');
    const provisional=d.funds.some(f=>f.netFlowUsdM===null);
    // The provider rounds each fund separately to 0.1m USD.
    const reported=sum(d.funds.filter(f=>f.netFlowUsdM!==null).map(f=>f.netFlowUsdM));
    if(Math.abs(reported-d.totalUsdM)>0.05*(d.funds.length+1)+1e-8)throw new Error('Niezgodna suma funduszy CryptoETF');
    rows.push({date:d.date,flowUsd:Math.round(d.totalUsdM*1e6),provisional});
  }
  return [...new Map(rows.map(x=>[x.date,x])).values()].sort((a,b)=>a.date.localeCompare(b.date)).slice(-20);
}
export function decodeCryptoETF(text){
  const messages=text.trim().startsWith('{')?[JSON.parse(text)]:text.split(/\r?\n\r?\n/).flatMap(event=>{const data=event.split(/\r?\n/).filter(l=>l.startsWith('data:')).map(l=>l.slice(5).trimStart()).join('\n');return data?[JSON.parse(data)]:[];});
  const result=messages.find(x=>x.id===3)?.result;
  if(!result||result.isError)throw new Error('Błąd odpowiedzi CryptoETF');
  const data=result.structuredContent??JSON.parse(result.content?.find(x=>x.type==='text')?.text||'null');
  const rows=parseCryptoETF(data);
  if(!rows.length)throw new Error('Brak sesji CryptoETF');
  return rows;
}
async function cryptoEtfRows(){
  const response=await fetch(CRYPTOETF_URL,{method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json, text/event-stream','MCP-Protocol-Version':'2025-03-26','User-Agent':'BigMoneyBTC/1.8.3 (personal research; read-only)'},body:JSON.stringify({jsonrpc:'2.0',id:3,method:'tools/call',params:{name:'get_fund_flows',arguments:{asset:'btc'}}}),signal:AbortSignal.timeout(14000),redirect:'error'});
  if(!response.ok)throw new Error('HTTP '+response.status);
  return decodeCryptoETF(await response.text());
}
export async function etfAgent(diagnostics, now=Date.now(), key=''){
  let rows=null,source=null;
  if(key){rows=await attempt('CoinGlass ETF','https://docs.coinglass.com/reference/etf-flows-history',async()=>{const d=await cgFetch('/api/etf/bitcoin/flow-history',key);const r=d.filter(x=>n(x.timestamp)>0&&n(x.flow_usd)!==null).map(x=>({date:iso(n(x.timestamp)).slice(0,10),flowUsd:n(x.flow_usd)})).sort((a,b)=>a.date.localeCompare(b.date)).slice(-20);if(!r.length)throw new Error('Brak sesji');return r;},diagnostics);if(rows)source='CoinGlass';}
  if(!rows){rows=await attempt('Farside ETF (publiczna tabela)','https://farside.co.uk/btc/',async()=>{const r=parseFarside(await fetchData('https://farside.co.uk/btc/',{type:'text'}));if(!r.length)throw new Error('Brak pełnych wierszy sesji / zmiana HTML');return r;},diagnostics);if(rows)source='Farside Investors';}
  if(!rows){rows=await attempt('CryptoETF.today (zapasowe ETF)','https://cryptoetf.today/en/mcp',cryptoEtfRows,diagnostics);if(rows)source='CryptoETF.today';}
  if(!rows)return null;
  const ny=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
  const localHour=Number(new Intl.DateTimeFormat('en-GB',{timeZone:'America/New_York',hour:'2-digit',hourCycle:'h23'}).format(new Date(now)));
  // Latest day may still be partial until evening NY. Retain only confirmed-ish older days.
  const closed=rows.filter(x=>x.date<ny||(x.date===ny&&localHour>=20));
  if(!closed.length)return null;
  const last=closed.at(-1),rolling=count=>{const tail=closed.slice(-count);return tail.length===count&&!tail.some(x=>x.provisional)?sum(tail.map(x=>x.flowUsd)):null;};
  return {source,last,last3:rolling(3),last5:rolling(5),rows:closed.filter(x=>!x.provisional),provisional:!!last.provisional,stale:!!last.provisional||now-Date.parse(last.date+'T00:00:00Z')>5*86400000};
}
export function parseRSS(xml,source){
  return [...xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)].map(m=>{
    const f=tag=>htmlText(m[1].match(new RegExp('<'+tag+'(?:\\s[^>]*)?>([\\s\\S]*?)<\\/'+tag+'>','i'))?.[1]||'');
    const title=f('title'),url=f('link'),stamp=Date.parse(f('pubDate')||f('dc:date'));
    return title&&/^https:\/\//.test(url)&&Number.isFinite(stamp)?{source,title:title.slice(0,250),url,date:iso(stamp)}:null;
  }).filter(Boolean).slice(0,12);
}
