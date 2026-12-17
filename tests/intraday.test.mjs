import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {MIN,RULES,aggregate,parseCandles,parseOKXCandles,parseOKXFlow,parseGate,parseOKX,marketFrame,advance,updateAudit,watchChecks} from '../core/intraday.mjs';
import {collectIntraday} from '../worker/intraday-source.mjs';
import {OKXCandleStream,streamCandles,connectStream,STREAM_URL} from '../worker/intraday-stream.mjs';
import {IntradayMonitor} from '../worker/intraday.mjs';
import worker from '../worker/index.mjs';
import {makeSession} from '../worker/auth.mjs';
const T=Date.UTC(2026,11,7,12,0);
const kline=(t,c=100,b=40,v=100)=>[t-MIN,c,c+0.1,c-0.1,c,1,t-1,v,1,1,b];
const candles=(t,count=90,price=100,buy=40)=>Array.from({length:count},(_,i)=>kline(t-(count-i-1)*MIN,price,buy));
const gate=(t,account=1.6)=>Array.from({length:50},(_,i)=>({time:(t-(50-i)*MIN)/1000,open_interest:1000+2*i,lsr_account:account,long_liq_usd:3,short_liq_usd:5}));
const okx=(t,account=false,ratio=2)=>({code:'0',data:Array.from({length:12},(_,i)=>[String(t-(12-i)*5*MIN),String(account?ratio:1000+5*i)])});
const rawFrame=(t=T)=>marketFrame({spot:parseCandles(candles(t,90,100,40),t+1000),futures:parseCandles(candles(t,90,100,55),t+1000),gate:parseGate(gate(t),t+1000),okxOI:parseOKX(okx(t),t+1000),okxAccounts:parseOKX(okx(t,true),t+1000)},t+1000);
function f(t,price=100,extra={}){
  const base=rawFrame(T);
  return {...base,at:t+1000,priceAt:t,price,latest:{t,c:price,h:price+.02,l:price-.02,o:price,v:100,b:40},levels:{low:99,high:101,at:T-MIN},m5:{t:Math.floor(t/(5*MIN))*5*MIN,c:100},...extra};
}
test('only genuinely closed aligned candles, no M5 through holes',()=>{
  const rows=candles(T,5);rows.push(kline(T+MIN));rows.push(rows[1]);rows.push(kline(T+1000));
  const parsed=parseCandles(rows,T+500);assert.equal(parsed.length,5);assert.equal(aggregate(parsed,5).length,1);assert.equal(aggregate(parsed.filter((_,i)=>i!==2),5).length,0);
  assert.equal(parseCandles([[T-MIN,100,98,99,100,1,T-1,100,0,1,50]],T+1).length,0);
  assert.equal(parseGate(gate(T),T+1).at(-1).t,T);
  assert.equal(parseOKX(okx(T),T+1).at(-1).t,T);
});
test('watch conditions: source freshness, explicit fallback, and disagreement',()=>{
  const frame=rawFrame();assert.equal(frame.ready,true);assert.equal(frame.primary.name,'OKX');
  assert.equal(watchChecks(frame,'SHORT').every(x=>x.ok),true);
  assert.equal(watchChecks({...frame,other:{fresh:true,account:.3}},'SHORT').every(x=>x.ok),false);
  assert.equal(watchChecks({...frame,spotBuy:null},'SHORT').every(x=>x.ok),false);
  const old=marketFrame({spot:frame.candles},T+3*MIN);assert.equal(old.ready,false);
  const fallback=marketFrame({spot:frame.candles,gate:parseGate(gate(T),T+1)},T+1);
  assert.equal(fallback.primary.name,'Gate');assert.equal(fallback.ready,true);
  const result=advance('BTC',null,f(T));assert.equal(result.state.phase,'WATCH');assert.equal(result.events[0].level,99);
});
test('SHORT WATCH -> M1 BREAK -> closed M5 -> later retest -> confirmed -> invalidated',()=>{
  let r=advance('BTC',null,f(T));let s=r.state;
  const step=(t,p,extra={})=>{r=advance('BTC',s,f(t,p,extra));s=r.state;return r;};
  step(T+MIN,98.95,{levels:{low:98,high:102}});assert.equal(s.phase,'M1 BREAK');assert.equal(s.level,99);
  step(T+2*MIN,98.93);assert.equal(s.phase,'M1 BREAK');
  step(T+3*MIN,98.93);step(T+4*MIN,98.93);
  step(T+5*MIN,98.95,{m5:{t:T+5*MIN,c:98.95},latest:{t:T+5*MIN,c:98.95,h:99,l:98.9}});
  assert.equal(s.phase,'M1 BREAK');assert.equal(s.m5At,T+5*MIN);assert.equal(s.retestAt,null);
  step(T+6*MIN,98.95,{spotBuy:.51,latest:{t:T+6*MIN,c:98.95,h:99,l:98.9}});assert.equal(s.phase,'M1 BREAK');assert.equal(s.retestAt,T+6*MIN);
  step(T+7*MIN,98.9,{spotBuy:.45});assert.equal(s.phase,'CONFIRMED');assert.equal(r.events.length,1);
  step(T+8*MIN,99.2);assert.equal(s.phase,'CONFIRMED');
  step(T+9*MIN,99.2);assert.equal(s.phase,'WAIT');assert.equal(r.events[0].stage,'INVALIDATED');
});
test('LONG symmetric; no early future M5, no duplicate events, expiry and gap',()=>{
  const base=f(T,100,{primary:{name:'Gate',account:.3,oi15:.5},other:{fresh:true,account:.4},spotBuy:.60,futuresBuy:.49,priorBuy:.5});
  let r=advance('ETH',null,base);assert.equal(r.state.side,'LONG');assert.equal(r.state.level,101);
  assert.equal(advance('ETH',r.state,base).events.length,0);
  r=advance('ETH',r.state,f(T+MIN,101.05));assert.equal(r.state.phase,'M1 BREAK');
  let s=r.state;
  for(let i=2;i<=5;i++)s=advance('ETH',s,f(T+i*MIN,101.1,{m5:{t:T+5*MIN,c:101.15},spotBuy:.6})).state;
  assert.equal(s.phase,'M1 BREAK');
  r=advance('ETH',s,f(T+6*MIN,101.1,{latest:{t:T+6*MIN,c:101.1,l:101,h:101.2},spotBuy:.6}));assert.equal(r.state.phase,'CONFIRMED');
  assert.equal(advance('ETH',r.state,f(T+8*MIN,101.1)).events[0].stage,'INVALIDATED');
  const stale={...s,phaseAt:T-31*MIN};assert.equal(advance('ETH',stale,f(T+6*MIN,101.1)).events[0].stage,'EXPIRED');
});
test('unavailable data does not generate a signal or preserve active setup',()=>{
  const s=advance('BTC',null,f(T)).state;
  assert.equal(advance('BTC',s,f(T+MIN,98.9,{ready:false})).events[0].stage,'INVALIDATED');
  assert.equal(advance('BTC',null,f(T,100,{ready:false})).events.length,0);
});
test('audit exact target candle, directional net costs, missing not zero',()=>{
  const event=advance('BTC',null,f(T)).events[0];
  const r=updateAudit(event,[{t:T+5*MIN,c:99}],T+5*MIN);
  assert.equal(r.audit[5].status,'done');assert.ok(Math.abs(r.audit[5].netPct-.9)<1e-8);
  assert.equal(r.audit[15].status,'pending');
  assert.equal(updateAudit(r,[{t:T+16*MIN,c:97}],T+151*MIN).audit[15].status,'missing');
});
const okxCandles=(t)=>({code:'0',data:candles(t).map(r=>[r[0],r[1],r[2],r[3],r[4],'1','1',r[7],'1'].map(String)).reverse()});
const flowRows=(t,buy=40)=>({code:'0',data:Array.from({length:12},(_,i)=>[String(t-(12-i)*5*MIN),String(100-buy),String(buy)]).reverse()});
test('OKX candles: confirm flag, aligned close, no inferred taker volume',()=>{
  const raw=okxCandles(T);
  raw.data.unshift([String(T), '100','101','99','100','1','1','100','0']);
  raw.data.push([String(T+MIN),'100','101','99','100','1','1','100','1']);
  const rows=parseOKXCandles(raw,T+1);
  assert.equal(rows.length,90);assert.equal(rows.at(-1).t,T);
  assert.equal(rows.at(-1).b,null);assert.equal(aggregate(rows,5).at(-1).b,null);
  assert.equal(parseOKXFlow({code:'0',data:[[String(T),'60','40'],[String(T-5*MIN),'0','0']]},T+1).at(-1).share,null);
  assert.equal(parseOKXFlow(flowRows(T),T+1).at(-1).share,.4);
});
function fakeRequest(t=T){
  return async url=>{
    url=String(url);
    const bucket=Math.floor(t/(5*MIN))*5*MIN;
    if(url.includes('/market/candles')&&url.includes('-USDT-SWAP'))return Response.json(okxCandles(t));
    if(url.includes('taker-volume-contract'))return Response.json(flowRows(bucket,55));
    if(url.includes('taker-volume?'))return Response.json(flowRows(bucket));
    if(url.includes('contract_stats'))return Response.json(gate(t));
    if(url.includes('open-interest-history'))return Response.json(okx(bucket));
    if(url.includes('long-short-account'))return Response.json(okx(bucket,true));
    throw Error('unexpected URL '+url);
  };
}
test('collector exclusively OKX swap price + OKX flow, optional futures, Gate fallback',async()=>{
  const fetcher=fakeRequest(),urls=[];
  const a=await collectIntraday('BTC',{now:T+1,request:async url=>{urls.push(url);return fetcher(url);}});
  assert.equal(a.ready,true);assert.equal(a.priceSource,'OKX BTC-USDT-SWAP');assert.equal(a.price,100);
  assert.equal(a.spotBuy,.4);assert.equal(a.futuresBuy,.55);assert.equal(a.spotFlowAt,T);
  assert.equal(a.candles.at(-1).b,null);assert.equal(urls.length,6);assert.ok(urls.every(x=>!x.includes('binance')));
  const b=await collectIntraday('ETH',{now:T+1,request:async url=>{
    if(url.includes('taker-volume-contract')||url.includes('rubik/stat/contracts/'))return new Response('',{status:403});
    return fetcher(url);
  }});
  assert.equal(b.ready,true);assert.equal(b.primary.name,'Gate');assert.equal(b.futuresBuy,null);
  assert.equal(b.sources.futuresFlow.status,'error');assert.equal(b.sources.priceCandles.status,'ok');
  const missing=await collectIntraday('BTC',{now:T+1,request:async url=>url.includes('taker-volume?')?new Response('',{status:403}):fetcher(url)});
  assert.equal(missing.ready,false);assert.equal(missing.spotBuy,null);assert.equal(missing.price,100);assert.equal(missing.sources.priceCandles.status,'ok');
  const stale=await collectIntraday('BTC',{now:T+1,request:async url=>url.includes('taker-volume?')?Response.json(flowRows(T-10*MIN)):fetcher(url)});
  assert.equal(stale.ready,false);assert.equal(stale.spotBuy,null);
  const mismatch=await collectIntraday('BTC',{now:T+1,request:async url=>url.includes('taker-volume-contract')?Response.json(flowRows(T-5*MIN,55)):fetcher(url)});
  assert.equal(mismatch.ready,true);assert.equal(mismatch.futuresBuy,null);
  await assert.rejects(collectIntraday('DOGE',{request:fetcher}));
});
test('5m cache reuse, source isolation, and no price rollback from upstream caches',async()=>{
  const cache={},limits={},urls=[];
  const request=t=>async url=>{urls.push(url);return fakeRequest(t)(url);};
  const first=await collectIntraday('BTC',{now:T+1,request:request(T),cache,limits});
  assert.equal(first.ready,true);assert.equal(urls.length,6);
  urls.length=0;
  const next=await collectIntraday('BTC',{now:T+MIN+1,request:request(T+MIN),cache,limits});
  assert.equal(next.ready,true);assert.equal(urls.length,2);
  assert.equal(next.sources.spotFlow.status,'cached');assert.equal(next.spotFlowAt,T);
  assert.equal(next.priceAt,T+MIN);
  const old=await collectIntraday('BTC',{now:T+2*MIN+1,request:request(T),cache,limits});
  assert.equal(old.priceAt,T+MIN);assert.equal(old.chart.length,90);
});
test('429 preserves last chart, respects Retry-After across assets, no stale signal',async()=>{
  const cache={},ethCache={},limits={};
  await collectIntraday('BTC',{now:T+1,request:fakeRequest(T),cache,limits});
  await collectIntraday('ETH',{now:T+1,request:fakeRequest(T),cache:ethCache,limits});
  const t=T+MIN+1,fail=async url=>url.includes('/market/candles')?new Response('',{status:429,headers:{'Retry-After':'120'}}):fakeRequest(T+MIN)(url);
  const blocked=await collectIntraday('BTC',{now:t,request:fail,cache,limits});
  assert.equal(blocked.ready,false);assert.equal(blocked.spotFresh,false);
  assert.equal(blocked.price,100);assert.equal(blocked.priceAt,T);assert.equal(blocked.chart.length,90);
  assert.equal(blocked.spotBuy,.4);assert.equal(blocked.sources.priceCandles.retryAt,t+120000);
  assert.equal(advance('BTC',null,blocked).events.length,0);
  let candlesCalls=0;
  const request=async url=>{if(url.includes('/market/candles'))candlesCalls++;return fakeRequest(T+2*MIN)(url);};
  const other=await collectIntraday('ETH',{now:t+MIN,request,cache:ethCache,limits});
  assert.equal(candlesCalls,0);assert.equal(other.sources.priceCandles.status,'limited');assert.equal(other.priceAt,T);
  const recovered=await collectIntraday('ETH',{now:t+2*MIN,request:fakeRequest(T+3*MIN),cache:ethCache,limits});
  assert.equal(recovered.ready,true);assert.equal(recovered.priceAt,T+3*MIN);
  assert.equal(Object.keys(limits).length,0);
});
test('independent source data remains visible even when price unavailable',async()=>{
  const frame=await collectIntraday('ETH',{now:T+1,request:async url=>url.includes('/market/candles')?Response.json({code:'50011'}):fakeRequest(T)(url)});
  assert.equal(frame.price,null);assert.equal(frame.ready,false);assert.equal(frame.spotBuy,.4);assert.equal(frame.futuresBuy,.55);
  assert.equal(frame.sources.priceCandles.status,'limited');assert.equal(frame.sources.spotFlow.status,'ok');
});
const wsMessage=(asset,t,confirm='1')=>JSON.stringify({arg:{channel:'candle1m',instId:asset+'-USDT-SWAP'},data:[[String(t-MIN),'100','101','99','100','1','1','100',confirm]]});
test('WS validates instrument, candle alignment and completion; subscribes both and reconnects with backoff',async()=>{
  let t=T+1,enabled=true,calls=0,saved=[],retry={},sock;
  class MockSocket{
    constructor(){this.readyState=1;this.events={};this.sent=[];}
    addEventListener(name,fn){this.events[name]=fn;}
    accept(){}
    send(s){this.sent.push(s);}
    close(){this.readyState=3;this.events.close?.();}
    emit(s){this.events.message?.({data:s});}
  }
  const stream=new OKXCandleStream({clock:()=>t,enabled:()=>enabled,timers:false,connect:async()=>{calls++;return sock=new MockSocket();},onCandles:(asset,rows)=>saved.push({asset,rows}),onRetry:r=>retry=r});
  await stream.ensure();assert.equal(calls,1);assert.equal(stream.snapshot().connected,true);
  assert.deepEqual(JSON.parse(sock.sent[0]).args.map(x=>x.instId),['BTC-USDT-SWAP','ETH-USDT-SWAP']);
  sock.emit(wsMessage('BTC',T,'0'));sock.emit(wsMessage('DOGE',T));sock.emit(wsMessage('BTC',T+MIN));assert.equal(saved.length,0);
  sock.emit(wsMessage('BTC',T));sock.emit(wsMessage('ETH',T));assert.equal(saved.length,2);
  assert.equal(streamCandles(wsMessage('BTC',T),T+1).rows[0].t,T);
  t+=21000;stream.heartbeat();assert.equal(sock.sent.at(-1),'ping');
  t+=10001;stream.heartbeat();assert.equal(stream.snapshot().connected,false);assert.ok(retry.until>t);
  await stream.ensure();assert.equal(calls,1);
  t=retry.until;await stream.ensure();assert.equal(calls,2);enabled=false;stream.stop();assert.equal(stream.snapshot().connected,false);
  await stream.ensure();assert.equal(calls,2);
  await assert.rejects(connectStream(async(url,init)=>{assert.equal(url,STREAM_URL);assert.equal(init.headers.Upgrade,'websocket');return new Response('',{status:429,headers:{'Retry-After':'120'}});}),e=>e.retryMs===120000);
});
test('healthy WebSocket takes precedence over REST cooldown, preserves instrument and fills history',async()=>{
  const stream={connected:true,rows:parseOKXCandles(okxCandles(T),T+1)};
  const limits={'https://www.okx.com/api/v5/market/candles':{until:T+10*MIN,error:'HTTP 429',failures:4}},cache={};
  let calls=0;
  const frame=await collectIntraday('BTC',{now:T+1,cache,limits,stream,request:async url=>{if(url.includes('/market/candles'))calls++;return fakeRequest(T)(url);}});
  assert.equal(calls,0);assert.equal(frame.ready,true);assert.equal(frame.priceTransport,'websocket');assert.equal(frame.sources.priceCandles.endpoint,'ws.okx.com');
  assert.equal(frame.priceSource,'OKX BTC-USDT-SWAP');assert.ok(limits['https://www.okx.com/api/v5/market/candles']);
  const gap={connected:true,rows:parseOKXCandles(okxCandles(T),T+1).slice(-5)};
  const missing=await collectIntraday('ETH',{now:T+1,stream:gap,cache:{},limits,request:fakeRequest(T)});
  assert.equal(missing.price,100);assert.equal(missing.spotFresh,true);assert.equal(missing.ready,false);assert.equal(missing.contiguousM1,5);
  const old=await collectIntraday('BTC',{now:T+3*MIN,cache,limits,stream:{...stream,connected:false},request:fakeRequest(T+3*MIN)});
  assert.equal(old.ready,false);assert.equal(old.spotFresh,false);assert.equal(old.price,100);assert.equal(old.sources.candleStream.status,'error');
  const filled=await collectIntraday('ETH',{now:T+1,stream:gap,cache:{},limits:{},request:fakeRequest(T)});
  assert.equal(filled.ready,true);assert.equal(filled.priceTransport,'websocket');assert.equal(filled.contiguousM1,90);
});
test('levels cannot bridge an old range and a new M5 after missing minutes',()=>{
  const base=rawFrame(T),old=base.candles.slice(0,-10),recent=base.candles.slice(-5);
  const frame=marketFrame({spot:[...old,...recent],futures:base.candles,gate:parseGate(gate(T),T+1),okxOI:parseOKX(okx(T),T+1),okxAccounts:parseOKX(okx(T,true),T+1)},T+1);
  assert.equal(frame.contiguousM1,5);assert.equal(frame.levels,null);assert.equal(frame.ready,false);
});
test('old Binance episodes and audit cannot be compared against OKX swap',()=>{
  const old=advance('BTC',null,f(T));
  const result=advance('BTC',old.state,f(T+MIN,100,{priceSource:'OKX BTC-USDT-SWAP'}));
  assert.equal(result.state.phase,'WAIT');assert.equal(result.events[0].stage,'INVALIDATED');assert.equal(result.events[0].levelSource,'Binance spot');
  assert.equal(updateAudit(old.events[0],[{t:T+5*MIN,c:99}],T+5*MIN,'OKX BTC-USDT-SWAP').audit[5].status,'pending');
  const ev={...old.events[0],priceSource:'OKX BTC-USDT-SWAP'};
  assert.equal(updateAudit(ev,[{t:T+5*MIN,c:99}],T+5*MIN,'OKX BTC-USDT-SWAP').audit[5].status,'done');
});
test('OKX confirmation waits for completed spot interval ending after retest',()=>{
  const extra={priceSource:'OKX BTC-USDT-SWAP',flowWindow:'closed-5m'};
  const s={phase:'M1 BREAK',side:'SHORT',priceSource:extra.priceSource,id:String(T),level:99,opposite:101,venue:'OKX',phaseAt:T,breakAt:T+MIN,m5At:T+5*MIN,retestAt:null,lastBar:T+5*MIN};
  const r=advance('BTC',s,f(T+6*MIN,98.95,{...extra,spotFlowAt:T+5*MIN,spotBuy:.4,latest:{t:T+6*MIN,c:98.95,h:99,l:98.9}}));
  assert.equal(r.state.phase,'M1 BREAK');assert.equal(r.state.retestAt,T+6*MIN);
  let state=r.state;
  for(let i=7;i<=10;i++)state=advance('BTC',state,f(T+i*MIN,98.9,{...extra,spotFlowAt:i===10?T+10*MIN:T+5*MIN,spotBuy:.4})).state;
  assert.equal(state.phase,'CONFIRMED');
});
function storage(){
  const db=new DatabaseSync(':memory:');let alarm=null;
  return {db,sql:{exec(q,...params){
    const s=db.prepare(q);const rows=/^SELECT\b/i.test(q)?s.all(...params):(s.run(...params),[]);
    return {toArray:()=>rows};
  }},async getAlarm(){return alarm;},async setAlarm(t){alarm=t;},async deleteAlarm(){alarm=null;},
  transactionSync(fn){db.exec('BEGIN');try{const v=fn();db.exec('COMMIT');return v;}catch(e){db.exec('ROLLBACK');throw e;}}};
}
test('DO alarms start, persist, export, pause; independent of D1',async()=>{
  const st=storage(),monitor=new IntradayMonitor({storage:st},{});
  const get=path=>monitor.fetch(new Request('https://internal'+path));
  const post=path=>monitor.fetch(new Request('https://internal'+path,{method:'POST'}));
  const original=globalThis.fetch;
  try{
    const before=await (await get('/status')).json();assert.equal(before.enabled,false);assert.equal(before.assets.BTC,null);
    await post('/watchdog');assert.equal(await st.getAlarm(),null);
    await post('/start');assert.ok(await st.getAlarm());
    globalThis.fetch=fakeRequest(Math.floor(Date.now()/MIN)*MIN);
    await monitor.alarm();const after=await (await get('/status')).json();
    assert.equal(after.enabled,true);assert.ok(after.lastRun);assert.ok(after.assets.BTC);assert.ok(after.assets.ETH);assert.ok(monitor.get('sourceCache:BTC').priceCandles.rows.length);assert.ok(monitor.get('sourceCache:ETH').priceCandles.rows.length);
    const exp=await (await get('/export')).json();assert.equal(exp.timeline.length,2);
    const compact=await (await get('/replay')).json();assert.equal(compact.timeline.length,2);assert.equal(compact.timeline[0].price,exp.timeline[0].price);
    const reloaded=new IntradayMonitor({storage:st},{});assert.equal((await (await reloaded.fetch(new Request('https://internal/status'))).json()).enabled,true);
    await post('/pause');assert.equal(await st.getAlarm(),null);await post('/watchdog');assert.equal(await st.getAlarm(),null);
  }finally{globalThis.fetch=original;st.db.close();}
});
test('intraday routes authenticated and POST protected; no public watchdog',async()=>{
  let called=0;
  const env={PANEL_PASSWORD:'test-password-123',SESSION_SECRET:'s'.repeat(48),INGEST_TOKEN:'i'.repeat(48),INTRADAY:{idFromName:x=>x,get:()=>({fetch:async()=>{called++;return Response.json({ok:true});}})}};
  const cookie='bm_session='+await makeSession(env.SESSION_SECRET+'|'+env.PANEL_PASSWORD);
  const req=(path,init)=>new Request('https://panel.example/api/intraday/'+path,init);
  assert.equal((await worker.fetch(req('status'),env)).status,401);
  assert.equal((await worker.fetch(req('start',{method:'POST',headers:{cookie,Origin:'https://evil.example'}}),env)).status,403);
  assert.equal((await worker.fetch(req('start',{headers:{cookie}}),env)).status,405);
  assert.equal((await worker.fetch(req('watchdog',{method:'POST',headers:{cookie}}),env)).status,404);
  assert.equal(called,0);
  assert.equal((await worker.fetch(req('start',{method:'POST',headers:{cookie}}),env)).status,200);
  assert.equal((await worker.fetch(req('export',{headers:{cookie}}),env)).headers.get('Content-Disposition'),'attachment; filename="big-money-intraday.json"');
  assert.equal(called,2);
});
