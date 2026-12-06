import test from 'node:test';
import assert from 'node:assert/strict';
import config from '../config.json' with {type:'json'};
import {bybitPositioningAgent,parseBybitPositioning} from '../agents/bybit.mjs';
import {primaryPositioningAgent} from '../agents/positioning.mjs';
import {compareVenues} from '../core/venue-comparison.mjs';
import {analyzeMarket} from '../core/intelligence.mjs';
import {makeBriefData,buildCombinedReport} from '../core/brief.mjs';
const H=3600000,now=Date.parse('2026-12-06T16:25:00Z'),end=Math.floor(now/H)*H,iso=t=>new Date(t).toISOString();
function raw(asset='BTC'){
 const symbol=asset+'USDT',wrap=list=>({retCode:0,time:now,result:{category:'linear',symbol,list}});
 return {
  accounts:wrap([{symbol,timestamp:String(end),buyRatio:'0.73',sellRatio:'0.27'}]),
  oi:wrap(Array.from({length:26},(_,i)=>({timestamp:String(end-i*H),openInterest:String(200+i),singleOpenInterest:String(100+i/2)}))),
  ticker:wrap([{symbol,fundingRate:'-0.00004',fundingIntervalHour:'4',nextFundingTime:String(end+4*H)}])
 };
}
test('Bybit BTC/ETH use base asset OI, exact 4/24h references and normalized funding',()=>{
 for(const a of ['BTC','ETH']){
  const r=parseBybitPositioning(a,raw(a),now);
  assert.equal(r.source,'Bybit '+a+'USDT perpetual');
  assert.equal(r.accounts.longShare,.73);
  assert.equal(r.oi.quantity,100);assert.equal(r.oi.unit,a);
  assert.equal(r.oi.change4h,(100/102-1)*100);assert.equal(r.oi.change24h,(100/112-1)*100);
  assert.equal(r.funding.normalized8h,-.008);
 }
});
test('Bybit malformed, future and stale observations are rejected; gaps never filled',()=>{
 const r=raw();r.accounts.result.list[0].buyRatio='0.9';
 r.oi.result.list=r.oi.result.list.filter(x=>+x.timestamp!==end-4*H);
 r.ticker.time=now-6*60000;
 const x=parseBybitPositioning('BTC',r,now);
 assert.equal(x.accounts,null);assert.equal(x.oi.change4h,null);assert.equal(x.funding,null);
 const y=raw();y.oi.result.list.push(y.oi.result.list[0]);y.accounts.result.list[0].timestamp=String(end+H);y.ticker.result.list[0].fundingIntervalHour='';
 const z=parseBybitPositioning('BTC',y,now);assert.equal(z.oi,null);assert.equal(z.accounts,null);assert.equal(z.funding,null);
 const mixed=raw();delete mixed.oi.result.list[4].singleOpenInterest;assert.equal(parseBybitPositioning('BTC',mixed,now).oi.change4h,null);
 const legacy=raw();for(const x of legacy.oi.result.list)delete x.singleOpenInterest;assert.equal(parseBybitPositioning('BTC',legacy,now).oi.change4h,(200/204-1)*100);
 const bad=raw();bad.oi.result.symbol='ETHUSDT';bad.ticker.result.list[0].symbol='ETHUSDT';
 assert.equal(parseBybitPositioning('BTC',bad,now).oi,null);assert.equal(parseBybitPositioning('BTC',bad,now).funding,null);
});
test('collector calls only three public read-only endpoints without a key; errors nonfatal',async()=>{
 const r=raw(),diag=[],urls=[];
 const x=await bybitPositioningAgent('BTC',diag,now,async url=>{urls.push(url);return url.includes('account-ratio')?r.accounts:url.includes('open-interest')?r.oi:r.ticker;});
 assert.equal(x.accounts.longShare,.73);assert.equal(diag.length,3);assert.ok(diag.every(d=>d.status==='ok'));assert.ok(urls.every(u=>u.startsWith('https://api.bytick.com/v5/market/')));
 const logs=[],y=await bybitPositioningAgent('ETH',logs,now,async()=>{throw Error('HTTP 403');});
 assert.equal(y.accounts,null);assert.equal(y.oi,null);assert.equal(y.funding,null);assert.ok(logs.every(x=>x.status==='error'));
});
function fixture(){
 const at=iso(now),hour=iso(end),market={price:100,priceAt:at,source:'Binance BTC/USDT',currency:'USDT',change24h:2,
 candles:Array.from({length:48},(_,i)=>({time:end-(48-i)*H,open:100,close:100,high:110,low:90})),flow4h:{buyShare:.5,hours:4,endAt:hour}};
 const p={asset:'BTC',version:1,source:'OKX BTC-USDT-SWAP',collectedAt:at,accounts:{longShare:.7,at:hour},oi:{unit:'BTC',quantity:100,at:hour,change4h:-2,change24h:-3},funding:{normalized8h:-.005,at,baselineCount:21,baselineP10:-.01,baselineP90:.01,intervalHours:8}};
 return {observedAt:at,startedAt:at,market,positioning:{BTC:p},bybit:{BTC:parseBybitPositioning('BTC',raw(),now)},diagnostics:[]};
}
test('cross-venue agreement compares like timestamps and is not a trade confirmation',()=>{
 const d=fixture(),a=analyzeMarket(d,config),p=a.positioning.BTC;
 assert.equal(p.comparison.status,'aligned');assert.equal(p.comparison.checks.length,3);assert.ok(p.comparison.checks.every(c=>c.status==='agree'));
 assert.equal(p.direction,null);assert.equal(a.decision.action,'WAIT');
 d.bybit.BTC.oi.change4h=5;
 let q=analyzeMarket(d,config).positioning.BTC.comparison;
 assert.equal(q.status,'mixed');assert.equal(q.checks[2].status,'differ');
 d.bybit.BTC.oi.at=iso(end-H);q=analyzeMarket(d,config).positioning.BTC.comparison;
 assert.equal(q.status,'partial');assert.equal(q.checks[2].status,'unavailable');
 d.bybit.BTC.collectedAt=iso(now-21*60000);assert.equal(analyzeMarket(d,config).positioning.BTC.comparison.status,'unavailable');
});
test('Bybit corroboration never changes preexisting rule gates or audit signals',()=>{
 const d=fixture();
 Object.assign(d.positioning.BTC,{oi:{...d.positioning.BTC.oi,change4h:3},funding:{...d.positioning.BTC.funding,normalized8h:.03},
  spotFlow4h:{source:'OKX BTC spot (all pairs)',buyShare:.42,hours:4,endAt:iso(end)},
  futuresFlow4h:{source:'OKX BTC-USDT-SWAP',buyShare:.58,hours:4,endAt:iso(end)}});
 const a=analyzeMarket(d,config);assert.equal(a.decision.action,'SELL');assert.equal(a.decision.ruleVersion,3);
 assert.equal(a.positioning.BTC.comparison.status,'mixed');
 delete d.bybit;const b=analyzeMarket(d,config);
 assert.deepEqual(a.decision,b.decision);assert.deepEqual(a.observations,b.observations);
});
test('report exposes current and historical Bybit data; older rows remain compatible',()=>{
 const d=fixture(),a=analyzeMarket(d,config),s={observedAt:d.observedAt,data:d,analysis:a};
 const r=makeBriefData({snapshot:s},now);assert.equal(r.positioning.BTC.comparison.bybit.longShare,.73);assert.equal(r.positioning.BTC.comparison.status,'aligned');
 const old=structuredClone(s);old.observedAt=iso(now-H);delete old.analysis.positioning.BTC.comparison;
 const w=buildCombinedReport({snapshot:s,rows:[old,s],from:iso(now-7*24*H),to:iso(now),historyModelReady:false},config,now);
 const table=w.evidence.timeline,c=table.columns.indexOf('BTC_bybit_longShare');
 assert.equal(table.rows[0][c],null);assert.equal(table.rows[1][c],.73);
 assert.ok(table.rows.every(r=>r.length===table.columns.length));
 assert.equal(w.summary.venueComparison.BTC.aligned,1);assert.equal(w.summary.venueComparison.BTC.legacy,1);
});
test('prefer OKX first; no Binance futures request if OKX is complete',async()=>{
 const asset='BTC',instId='BTC-USDT-SWAP',urls=[];
 const source={oi:Array.from({length:26},(_,i)=>[String(end-i*H),'1000',String(100+i),'1000000']),accounts:[[String(end),'2.333333333333']],top:[[String(end),'1']],
 history:Array.from({length:24},(_,i)=>({instId,fundingTime:String(end-i*8*H),realizedRate:'0.0001'})),
 funding:[{instId,ts:String(now),fundingTime:String(end+8*H),prevFundingTime:String(end),fundingRate:'0.0003'}],
 spot:Array.from({length:5},(_,i)=>[String(end-i*H),'58','42']),futures:Array.from({length:5},(_,i)=>[String(end-i*H),'42','58'])};
 const diag=[];const x=await primaryPositioningAgent(asset,diag,now,async url=>{urls.push(url);if(!url.includes('okx.com'))throw Error('Unexpected non-OKX URL');
 const data=url.includes('open-interest-history')?source.oi:url.includes('long-short-account')?source.accounts:url.includes('long-short-position')?source.top:url.includes('funding-rate-history')?source.history:url.includes('funding-rate?')?source.funding:url.includes('taker-volume-contract')?source.futures:source.spot;
 return {code:'0',data};});
 assert.equal(x.source,'OKX BTC-USDT-SWAP');assert.ok(x.funding);assert.equal(urls.length,7);assert.ok(urls.every(u=>u.includes('okx.com')));
});
