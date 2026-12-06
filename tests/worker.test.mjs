import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import worker from '../worker/index.mjs';
import {makeSession,verifySession} from '../worker/auth.mjs';
function mockDb(){
  const db=new DatabaseSync(':memory:');db.exec(readFileSync(new URL('../migrations/0001_init.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../migrations/0002_history_model.sql',import.meta.url),'utf8'));
  const wrap=(sql,args=[])=>({bind(...a){return wrap(sql,a);},async first(){return db.prepare(sql).get(...args)||null;},async all(){return {results:db.prepare(sql).all(...args)};},async run(){return db.prepare(sql).run(...args);}});
  return {prepare:sql=>wrap(sql),async batch(stmts){db.exec('BEGIN');try{for(const s of stmts)await s.run();db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}},close:()=>db.close()};
}
const req=(path,init)=>new Request('https://panel.example'+path,init);
const env=()=>({DB:mockDb(),PANEL_PASSWORD:'very-long-test-password',SESSION_SECRET:'s'.repeat(48),INGEST_TOKEN:'i'.repeat(48),ASSETS:{fetch:async()=>new Response('private app')}});
test('session signing, expiry, forgery',async()=>{const t=await makeSession('x'.repeat(32));assert.equal(await verifySession(t,'x'.repeat(32)),true);assert.equal(await verifySession(t+'1','x'.repeat(32)),false);assert.equal(await verifySession(t,'y'.repeat(32)),false);assert.equal(await verifySession(t,'x'.repeat(32),Date.now()+13*3600000),false);});
test('private panel, API and exports require password; ingestion token only',async()=>{const e=env();try{
  assert.equal((await worker.fetch(req('/api/dashboard'),e)).status,401);
  assert.equal((await worker.fetch(req('/api/export'),e)).status,401);
  assert.match(await (await worker.fetch(req('/app.js'),e)).text(),/Prywatny terminal/);
  assert.equal((await worker.fetch(req('/api/ingest',{method:'POST',body:'{}'}),e)).status,401);
  assert.equal((await worker.fetch(req('/api/history/ingest',{method:'POST',body:'{}'}),e)).status,401);
  assert.equal((await worker.fetch(req('/api/history/ingest',{method:'POST',headers:{Authorization:'Bearer '+e.INGEST_TOKEN},body:'{}'}),e)).status,400);
  const nope=await worker.fetch(req('/auth/login',{method:'POST',body:'password=wrong'}),e);assert.equal(nope.status,401);
  const good=await worker.fetch(req('/auth/login',{method:'POST',body:new URLSearchParams({password:e.PANEL_PASSWORD})}),e);assert.equal(good.status,303);assert.match(good.headers.get('Set-Cookie'),/HttpOnly; Secure; SameSite=Strict/);
  const cookie=good.headers.get('Set-Cookie').split(';')[0];
  assert.equal((await worker.fetch(req('/api/evaluate',{method:'POST',body:'{}'}),e)).status,401);
  assert.equal((await worker.fetch(req('/api/evaluate',{method:'POST',headers:{cookie,Origin:'https://evil.example'},body:'{}'}),e)).status,403);
  assert.equal((await worker.fetch(req('/api/evaluate',{method:'POST',headers:{cookie},body:'{}'}),e)).status,400);

  const empty=await worker.fetch(req('/api/dashboard',{headers:{cookie}}),e);assert.equal(empty.status,200);assert.equal((await empty.json()).snapshot,null);assert.equal((await worker.fetch(req('/api/export',{headers:{cookie}}),e)).status,409);
  const createdAt=new Date(Date.now()-1000).toISOString(),from='2021-01-01',toExclusive=createdAt.slice(0,10),days=(Date.parse(toExclusive)-Date.parse(from))/86400000;
  const counts={down:0,up:0,none:0,ambiguous:0},stats={episodes:0,first4:counts,first24:counts,deep24:0};
  const model={schema:1,kind:'btc-archive-cohorts',source:'Binance Data Vision / BTCUSDT spot + USD-M metrics',createdAt,from,toExclusive,days,hoursMatched:days*23,hoursConsidered:days*24,coverage:23/24,method:{oiGrowth4hPct:1.5,accountShare:.60,spotShare:.51,barrierPct:3.5,deepPct:6.3,regimePct:10,minEpisodes:50,minYears:3,metricsDelayMinutes:10,fundingIncluded:false},cohorts:Object.fromEntries(['long','short'].flatMap(s=>['all','crash','normal','rally'].map(r=>[s+':'+r,{...stats,byYear:{},recent365:stats}])) )};
  const modelResp=await worker.fetch(req('/api/history/ingest',{method:'POST',headers:{Authorization:'Bearer '+e.INGEST_TOKEN},body:JSON.stringify(model)}),e);
  assert.equal(modelResp.status,200);
  assert.equal((await (await worker.fetch(req('/api/dashboard',{headers:{cookie}}),e)).json()).historyModelReady,true);
  const now=new Date().toISOString(),data={schema:1,version:'1.0.0',revision:'abc',runId:'test-1',observedAt:now,market:{price:42000,source:'Test BTC/USD',currency:'USD',priceAt:now,change24h:-7},etf:null,sentiment:null,derivatives:null,news:null,diagnostics:[]};
  const send=()=>worker.fetch(req('/api/ingest',{method:'POST',headers:{Authorization:'Bearer '+e.INGEST_TOKEN,'Content-Type':'application/json'},body:JSON.stringify(data)}),e);
  const ing=await send();assert.equal(ing.status,200);assert.equal((await ing.json()).action,'WAIT');
  assert.equal((await (await send()).json()).duplicate,true);
  const dash=await (await worker.fetch(req('/api/dashboard',{headers:{cookie}}),e)).json();assert.equal(dash.snapshot.data.market.price,42000);assert.equal(dash.snapshot.analysis.historyComparison.status,'unknown');assert.equal(dash.snapshot.analysis.historyComparison.archive.from,'2021-01-01');assert.equal(dash.snapshot.paper,undefined);assert.equal(dash.snapshot.analysis.decision.action,'WAIT');assert.equal(dash.snapshot.analysis.questions.length,5);assert.equal(dash.history.length,1);
  const exportRes=await worker.fetch(req('/api/export',{headers:{cookie}}),e);assert.equal(exportRes.status,200);assert.match(exportRes.headers.get('Content-Disposition'),/attachment/);const str=await exportRes.text();const combined=JSON.parse(str);assert.equal(combined.summary.observations,1);assert.equal(combined.current.BTC.price,42000);assert.equal(combined.evidence.timeline.rows.length,1);assert.match(combined.instructions,/Audyt ostatnich 7 dni/);assert.equal(str.includes(e.PANEL_PASSWORD),false);assert.equal(str.includes(e.INGEST_TOKEN),false);
  assert.equal((await worker.fetch(req('/auth/logout',{method:'POST',headers:{cookie,Origin:'https://evil.example'}}),e)).status,403);
}finally{e.DB.close();}});
test('unconfigured worker fails closed',async()=>{assert.equal((await worker.fetch(req('/'),{})).status,503);});
test('bad login throttled',async()=>{const e=env();try{for(let i=0;i<5;i++)assert.equal((await worker.fetch(req('/auth/login',{method:'POST',body:'password=nope'}),e)).status,401);assert.equal((await worker.fetch(req('/auth/login',{method:'POST',body:'password=nope'}),e)).status,429);}finally{e.DB.close();}});
test('evaluations use read-only endpoint and save no trade scenario',async()=>{
 const e=env(),original=globalThis.fetch;
 try{
  const cookie='bm_session='+await makeSession(e.SESSION_SECRET+'|'+e.PANEL_PASSWORD);
  const now=Date.now(),H=3600000,end=Math.floor(now/H)*H;
  globalThis.fetch=async (url)=>{
    if(url.includes('/ticker/24hr'))return Response.json({lastPrice:'103',closeTime:Date.now(),priceChangePercent:'2'});
    if(url.includes('/klines'))return Response.json(Array.from({length:48},(_,i)=>[end-(48-i)*H,'100','125','95','102','1',end-(47-i)*H-1,'100',0,'0.5','60']));
    throw Error('unexpected network request');
  };
  const body=JSON.stringify({intent:'chcę kupić BTC teraz',mode:'spot',leverage:1,margin:100,risk:10});
  const send=()=>worker.fetch(req('/api/evaluate',{method:'POST',headers:{cookie,'Content-Type':'application/json'},body}),e);
  const r=await send();assert.equal(r.status,200);const data=await r.json();assert.equal(data.status,'WAIT');assert.equal(data.market.mode,undefined);assert.equal(data.input.asset,'BTC');assert.ok(data.plan);
  assert.equal((await e.DB.prepare('SELECT COUNT(*) AS n FROM snapshots').first()).n,0);
  for(let i=1;i<10;i++)assert.equal((await send()).status,200);
  assert.equal((await send()).status,429);
 }finally{globalThis.fetch=original;e.DB.close();}
});
test('static favicon available unauthenticated, no other private asset bypass',async()=>{
 const e=env();try{
  e.ASSETS.fetch=async req=>new Response(readFileSync(new URL('../public/favicon.svg',import.meta.url)));
  const icon=await worker.fetch(req('/favicon.svg'),e);assert.equal(icon.status,200);assert.equal(icon.headers.get('Content-Type'),'image/svg+xml');assert.match(await icon.text(),/<svg/);
  assert.equal((await worker.fetch(req('/api/dashboard'),e)).status,401);
  assert.match(await (await worker.fetch(req('/app.js'),e)).text(),/Prywatny terminal/);
 }finally{e.DB.close();}
});
