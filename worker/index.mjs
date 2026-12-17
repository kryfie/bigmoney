import {series} from './series.mjs';
import config from '../config.json' with {type:'json'};
import {authReady,makeSession,verifySession,sessionCookie,clearCookie,cookie,sameSecret,sameOrigin,hash} from './auth.mjs';
import {finite} from '../core/market-utils.mjs';
import {analyzeMarket} from '../core/intelligence.mjs';
import {normalizePlanInput,calculateTradePlan} from '../core/trade-plan.mjs';
import {fetchTradeMarket} from '../agents/trade-market.mjs';
import {carryInMs} from '../core/observations.mjs';
import {validHistoryModel,historyComparison} from '../core/history.mjs';
import {dueSlots,alertCandidates,compareRows,summarizeWeek,localParts} from '../core/report.mjs';
import {buildCombinedReport} from '../core/brief.mjs';
import {checkSchedules} from './scheduler.mjs';
import {intradayRequest,intradayWatchdog} from './intraday.mjs';
export {IntradayMonitor} from './intraday.mjs';
const HEADER={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'same-origin','Permissions-Policy':'camera=(), microphone=(), geolocation=()','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'"};
const response=(body,status=200,extra={})=>new Response(body,{status,headers:{...HEADER,...extra}});
const json=(data,status=200,extra={})=>response(JSON.stringify(data),status,{'Content-Type':'application/json; charset=utf-8',...extra});
const redirect=(path,cookieValue)=>response(null,303,{Location:path,...(cookieValue?{'Set-Cookie':cookieValue}:{})});
const html=(body,status=200)=>response(body,status,{'Content-Type':'text/html; charset=utf-8'});
const loginPage=(message='')=>html(`<!doctype html><html lang="pl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Big Money | prywatny panel</title><link rel="icon" type="image/svg+xml" href="/favicon.svg"><style>body{margin:0;background:#0b0e13;color:#e0e5f1;font:16px system-ui;display:grid;place-items:center;min-height:100vh}main{width:min(86vw,350px);padding:32px;background:#141922;border:1px solid #293242;border-radius:20px}small{color:#f0b90b;font-weight:700;letter-spacing:3px}h1{font-size:30px;margin:12px 0 6px}p{color:#acb5c5;line-height:1.55}input,button{box-sizing:border-box;display:block;width:100%;margin-top:12px;border-radius:10px;padding:14px;font:inherit}input{background:#0b0e13;color:#fff;border:1px solid #394658}button{background:#f0b90b;color:#111;border:0;font-weight:800;cursor:pointer}.error{color:#ff7373;font-size:13px}</style><main><small>BIG MONEY BTC</small><h1>Prywatny terminal</h1><p>Osobisty panel analizy rynku. Dostęp wyłącznie po zalogowaniu.</p>${message?'<p class="error">'+message+'</p>':''}<form action="/auth/login" method="post"><label for="password">Hasło</label><input id="password" name="password" type="password" autocomplete="current-password" maxlength="256" placeholder="Wpisz hasło" required autofocus><button type="submit">Zaloguj</button></form></main></html>`,message?401:200);
async function parsedAll(db,sql,...args){const r=await db.prepare(sql).bind(...args).all();return r.results.map(x=>JSON.parse(x.payload));}
async function latest(db){const r=await db.prepare('SELECT payload FROM snapshots ORDER BY observed_at DESC LIMIT 1').first();return r?JSON.parse(r.payload):null;}
async function timeRows(db,table,from,to){if(!['snapshots','alerts','reports'].includes(table))throw new Error('Bad table');return parsedAll(db,'SELECT payload FROM '+table+' WHERE observed_at>=? AND observed_at<=? ORDER BY observed_at ASC',from,to);}
// Drop heavy chunks not used by the audit before transmitting rows from D1.
async function auditRows(db,from,to){
  return parsedAll(db,"SELECT json_remove(payload,'$.data.market.candles','$.data.market.book','$.data.eth.candles','$.data.eth.book','$.data.news.feeds','$.data.derivatives.map','$.analysis.questions','$.analysis.scenarios') AS payload FROM snapshots WHERE observed_at>=? AND observed_at<=? ORDER BY observed_at ASC",from,to);
}
async function windowData(db,end){
  const to=new Date(end).toISOString(),from=new Date(Date.parse(to)-7*86400000).toISOString();
  const [rows,alerts,reports,carry]=await Promise.all([auditRows(db,from,to),timeRows(db,'alerts',from,to),timeRows(db,'reports',from,to),auditRows(db,new Date(Date.parse(from)-carryInMs).toISOString(),new Date(Date.parse(from)-1).toISOString())]);
  return {from,to,rows,alerts,reports,carry};
}
async function login(req,env){
  if(!sameOrigin(req))return html('Niedozwolone żądanie.',403);
  const raw=await req.text();if(raw.length>2048)return html('Nieprawidłowe żądanie.',400);
  const key=await hash(env.SESSION_SECRET+'|'+(req.headers.get('CF-Connecting-IP')||'local'));const now=Date.now(),windowStart=now-15*60000;
  // Atomic throttling: reserve an attempt before comparing password.
  const row=await env.DB.prepare('INSERT INTO auth_attempts(key,window_start,count) VALUES(?,?,1) ON CONFLICT(key) DO UPDATE SET count=CASE WHEN window_start<? THEN 1 ELSE count+1 END,window_start=CASE WHEN window_start<? THEN excluded.window_start ELSE window_start END RETURNING count').bind(key,now,windowStart,windowStart).first();
  if(row.count>5)return html('Zbyt wiele prób. Spróbuj ponownie za 15 minut.',429);
  const password=new URLSearchParams(raw).get('password')||'';
  if(!await sameSecret(password,env.PANEL_PASSWORD))return loginPage('Nieprawidłowe hasło.');
  await env.DB.prepare('DELETE FROM auth_attempts WHERE key=?').bind(key).run();
  // Password rotation invalidates sessions as well.
  return redirect('/',sessionCookie(await makeSession(env.SESSION_SECRET+'|'+env.PANEL_PASSWORD)));
}
async function latestHistory(db){
  const row=await db.prepare("SELECT payload FROM historical_models WHERE id='btc'").first();
  return row?JSON.parse(row.payload):null;
}
async function ingestHistory(req,env){
  if(!await sameSecret(req.headers.get('Authorization')||'','Bearer '+env.INGEST_TOKEN))return json({error:'unauthorized'},401);
  const raw=await req.text();if(raw.length>150000)return json({error:'payload too large'},413);
  let model;try{model=JSON.parse(raw);}catch{return json({error:'invalid JSON'},400);}
  if(!validHistoryModel(model))return json({error:'invalid or insufficient archive model'},400);
  const created=new Date(model.createdAt).toISOString();model.createdAt=created;
  await env.DB.prepare("INSERT INTO historical_models(id,created_at,payload) VALUES('btc',?,?) ON CONFLICT(id) DO UPDATE SET created_at=excluded.created_at,payload=excluded.payload WHERE excluded.created_at>historical_models.created_at").bind(created,JSON.stringify(model)).run();
  return json({ok:true});
}
async function ingest(req,env){
  if(!await sameSecret(req.headers.get('Authorization')||'','Bearer '+env.INGEST_TOKEN))return json({error:'unauthorized'},401);
  const raw=await req.text();if(raw.length>350000)return json({error:'payload too large'},413);
  let data;try{data=JSON.parse(raw);}catch{return json({error:'invalid JSON'},400);}
  if(data?.schema!==1||typeof data.runId!=='string'||!/^[A-Za-z0-9_-]{1,100}$/.test(data.runId)||!Number.isFinite(Date.parse(data.observedAt))||Math.abs(Date.now()-Date.parse(data.observedAt))>20*60000||!Array.isArray(data.diagnostics))return json({error:'invalid payload or timestamp'},400);
  data.observedAt=new Date(data.observedAt).toISOString();
  if(data.market&&(!finite(data.market.price)||data.market.price<=0||typeof data.market.source!=='string'))return json({error:'invalid market data'},400);
  const db=env.DB,existing=await db.prepare('SELECT run_id FROM snapshots WHERE run_id=?').bind(data.runId).first();
  if(existing)return json({ok:true,duplicate:true});
  const previous=await latest(db);
  if(previous&&previous.observedAt>=data.observedAt)return json({error:'stale or reordered snapshot'},409);
  const analysis=analyzeMarket(data,config),decision=analysis.decision;
  const model=await latestHistory(db);analysis.historyComparison=historyComparison(model,data,analysis,config);
  const snapshot={observedAt:data.observedAt,runId:data.runId,engineRevision:env.WORKER_REVISION||'local/unknown',config,data,analysis};
  const statements=[db.prepare('INSERT INTO snapshots(run_id,observed_at,payload) VALUES(?,?,?)').bind(data.runId,data.observedAt,JSON.stringify(snapshot))];
  const emitted=[];
  for(const a of alertCandidates(data,previous,config,decision,analysis.positioning)){
    const after=new Date(Date.parse(data.observedAt)-config.alertCooldownHours*3600000).toISOString();
    if(await db.prepare('SELECT id FROM alerts WHERE kind=? AND observed_at>=? LIMIT 1').bind(a.key,after).first())continue;
    const id=data.runId+'-'+emitted.length;emitted.push(a);
    statements.push(db.prepare('INSERT INTO alerts(id,kind,observed_at,payload) VALUES(?,?,?,?)').bind(id,a.key,a.at,JSON.stringify({...a,id})));
  }
  const slots=dueSlots(data.observedAt,config.timezone),written=[];
  for(const slot of slots){
    if(await db.prepare('SELECT id FROM reports WHERE id=?').bind(slot.id).first())continue;
    const morningId=localParts(data.observedAt,config.timezone).date+'-morning',morningRow=slot.kind==='morning'?null:await db.prepare('SELECT payload FROM reports WHERE id=?').bind(morningId).first();
    const morning=morningRow?JSON.parse(morningRow.payload):null;
    const report={...slot,observedAt:data.observedAt,runId:data.runId,price:data.market?.price??null,currency:data.market?.currency??null,source:data.market?.source??null,questions:analysis.questions,scenarios:analysis.scenarios,positioning:analysis.positioning,trendBenchmark:analysis.trendBenchmark,historyComparison:analysis.historyComparison,newsRisk:data.news?.risk??null,newsCounts:data.news?.counts??null,eth:data.eth?{price:data.eth.price,currency:data.eth.currency,source:data.eth.source,change24h:data.eth.change24h,priceAt:data.eth.priceAt}:null,smt:data.smt??null,decision,comparedToMorning:morning?{priceChange:morning.source===data.market?.source&&morning.price>0?(data.market.price/morning.price-1)*100:null,decisionBefore:morning.decision?.kind==='market-signal'?morning.decision.action:null,decisionNow:decision.action}:null,comparison:compareRows(snapshot,previous)};
    if(slot.kind==='weekly'){
      const w=await windowData(db,data.observedAt);
      const summary=summarizeWeek([...w.rows,snapshot],[...w.alerts,...emitted],w.reports,w.from,w.to,config,w.carry);
      // Keep archived/UI reports compact; the authenticated JSON export reconstructs full events.
      const {events:signalEvents,...signalStats}=summary.signalAudit,{events:smtEvents,...smtStats}=summary.smtAudit;
      report.summary={...summary,signalAudit:signalStats,smtAudit:smtStats};
    }
    written.push(slot.kind);
    statements.push(db.prepare('INSERT OR IGNORE INTO reports(id,kind,observed_at,payload) VALUES(?,?,?,?)').bind(slot.id,slot.kind,data.observedAt,JSON.stringify(report)));
  }
  await db.batch(statements);
  return json({ok:true,action:decision.action,reports:written,alerts:emitted.length,observedAt:data.observedAt});
}
async function dashboard(env){
  const db=env.DB,[s,history,reports,alerts,model]=await Promise.all([
    latest(db),
    parsedAll(db,"SELECT json_object('observedAt',observed_at,'data',json_object('market',json_object('price',json_extract(payload,'$.data.market.price'),'source',json_extract(payload,'$.data.market.source'),'currency',json_extract(payload,'$.data.market.currency'))),'analysis',json_object('decision',json_object('action',json_extract(payload,'$.analysis.decision.action')))) AS payload FROM snapshots ORDER BY observed_at DESC LIMIT 100"),
    parsedAll(db,'SELECT payload FROM reports ORDER BY observed_at DESC LIMIT 40'),
    parsedAll(db,'SELECT payload FROM alerts ORDER BY observed_at DESC LIMIT 40'),
    latestHistory(db)
  ]);
  return {snapshot:s,history:history.reverse().map(x=>({at:x.observedAt,price:x.data.market?.price??null,source:x.data.market?.source??null,currency:x.data.market?.currency??null,action:x.analysis?.decision?.action??null})),reports,alerts,historyModelReady:!!model,config,serverTime:new Date().toISOString()};
}
async function evaluateIdea(req,env){
  if(!sameOrigin(req))return json({error:'Niedozwolone żądanie.'},403);
  const raw=await req.text();if(raw.length>4096)return json({error:'Zbyt długie żądanie.'},413);
  let body;try{body=JSON.parse(raw);}catch{return json({error:'Nieprawidłowy JSON.'},400);}
  const input=normalizePlanInput(body);if(input.error)return json(input,400);
  const now=Date.now(),key=await hash(env.SESSION_SECRET+'|evaluate|'+(req.headers.get('CF-Connecting-IP')||'local')),start=now-60000;
  const row=await env.DB.prepare('INSERT INTO auth_attempts(key,window_start,count) VALUES(?,?,1) ON CONFLICT(key) DO UPDATE SET count=CASE WHEN window_start<? THEN 1 ELSE count+1 END,window_start=CASE WHEN window_start<? THEN excluded.window_start ELSE window_start END RETURNING count').bind(key,now,start,start).first();
  if(row.count>10)return json({error:'Zbyt wiele odczytów. Spróbuj za minutę.'},429);
  const diagnostics=[];
  // Only public read-only market requests, with a fixed allowlist of instruments. No user inputs persisted.
  const [context,market]=await Promise.all([latest(env.DB),fetchTradeMarket(input.asset,input.mode,diagnostics,now)]);
  return json({...calculateTradePlan(input,market,context,config,Date.now()),diagnostics,generatedAt:new Date().toISOString()});
}
async function exportCombined(req,env){
  const end=Date.now(),db=env.DB;
  const [record,model,w]=await Promise.all([db.prepare('SELECT payload FROM snapshots WHERE observed_at<=? ORDER BY observed_at DESC LIMIT 1').bind(new Date(end).toISOString()).first(),latestHistory(db),windowData(db,end)]),snapshot=record?JSON.parse(record.payload):null;
  if(!snapshot)return json({error:'Brak pierwszego odczytu agentów. Uruchom workflow.'},409);
  const data=buildCombinedReport({...w,snapshot,historyModelReady:!!model},config,end);
  return json(data,200,{'Content-Disposition':'attachment; filename="big-money-raport-'+w.to.slice(0,19).replace(/:/g,'-')+'.json"'});
}
export default {
  async scheduled(_controller,env,ctx){ctx.waitUntil(checkSchedules(env));ctx.waitUntil(intradayWatchdog(env).catch(e=>console.error('Intraday watchdog',String(e?.message||e))));},
  async fetch(req,env){
    try{
      const path=new URL(req.url).pathname;
      if(path==='/favicon.svg'&&['GET','HEAD'].includes(req.method)){
        const asset=await env.ASSETS.fetch(req),headers=new Headers(asset.headers);headers.set('Content-Type','image/svg+xml');for(const [k,v] of Object.entries(HEADER))headers.set(k,v);
        return new Response(asset.body,{status:asset.status,headers});
      }
      if(!authReady(env))return html('Panel nie jest skonfigurowany. Ustaw PANEL_PASSWORD (min. 12 znaków), SESSION_SECRET i INGEST_TOKEN (min. 32 znaki) oraz migrację D1.',503);
      if(path==='/api/history/ingest'&&req.method==='POST')return await ingestHistory(req,env);
      if(path==='/api/ingest'&&req.method==='POST')return await ingest(req,env);
      if(path==='/auth/login'&&req.method==='POST')return await login(req,env);
      const authenticated=await verifySession(cookie(req,'bm_session'),env.SESSION_SECRET+'|'+env.PANEL_PASSWORD);
      if(!authenticated)return path.startsWith('/api/')?json({error:'unauthorized'},401):loginPage();
      if(path==='/auth/logout'&&req.method==='POST')return sameOrigin(req)?redirect('/',clearCookie):json({error:'forbidden'},403);
      if(path==='/api/evaluate'&&req.method==='POST')return await evaluateIdea(req,env);
      if(path.startsWith('/api/intraday/')){
        const action=path.slice('/api/intraday'.length);
        const allowed={'/replay':'GET','/status':'GET','/export':'GET','/start':'POST','/pause':'POST'};
        if(!Object.hasOwn(allowed,action))return json({error:'not found'},404);
        if(req.method!==allowed[action])return json({error:'method not allowed'},405);
        if(req.method==='POST'&&!sameOrigin(req))return json({error:'forbidden'},403);
        const r=await intradayRequest(env,action,req.method);
        return response(r.body,r.status,{'Content-Type':'application/json; charset=utf-8',...(action==='/export'&&r.ok?{'Content-Disposition':'attachment; filename="big-money-intraday.json"'}:{})});
      }
      if(path==='/api/series'&&req.method==='GET')return await series(new URL(req.url));
      if(path==='/api/dashboard'&&req.method==='GET')return json(await dashboard(env));
      if(path==='/api/export'&&req.method==='GET')return await exportCombined(req,env);
      if(path.startsWith('/api/')||path.startsWith('/auth/'))return json({error:'not found'},404);
      if(!['GET','HEAD'].includes(req.method))return response('Method not allowed',405);
      const asset=await env.ASSETS.fetch(req),headers=new Headers(asset.headers);for(const [k,v] of Object.entries(HEADER))headers.set(k,v);
      return new Response(asset.body,{status:asset.status,headers});
    }catch(e){console.error('Panel error',String(e?.message||e).slice(0,200));return json({error:'Błąd serwera. Sprawdź migrację D1 i logi Workera.'},500);}
  }
};

// Cloudflare deployment
