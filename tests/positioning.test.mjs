import test from 'node:test';
import assert from 'node:assert/strict';
import config from '../config.json' with {type:'json'};
import {parsePositioning,positioningAgent} from '../agents/positioning.mjs';
import {analyzeMarket} from '../core/intelligence.mjs';
import {analyzePositioning} from '../core/positioning.mjs';
import {auditObservations} from '../core/observations.mjs';
import {calculateTradePlan,normalizePlanInput} from '../core/trade-plan.mjs';
const H=3600000,now=Date.parse('2026-12-05T12:15:00Z'),end=Math.floor(now/H)*H,iso=t=>new Date(t).toISOString(),at=iso(now);
function fixture(side='long',confirmed=true){
  const long=side==='long',up=!long,spot=up?.58:.42,fut=up?.42:.58;
  const price=100,market={source:'Binance BTC/USDT',currency:'USDT',price,priceAt:at,change24h:0,candles:Array.from({length:48},(_,i)=>({time:end-(48-i)*H,open:100,close:100,high:i<24?125:102,low:i<24?75:99})),flow4h:{buyShare:confirmed?spot:.50,hours:4,endAt:iso(end)}};
  const pos={version:1,asset:'BTC',source:'Binance BTCUSDT perpetual',collectedAt:at,
    oi:{quantity:100,at:iso(end),change4h:2,change24h:8},accounts:{longShare:long?.70:.30,at:iso(end)},topPositions:{longShare:.50,at:iso(end)},
    funding:{intervalHours:8,normalized8h:long?.03:-.03,baselineCount:21,baselineP10:-.01,baselineP90:.01,at},
    futuresFlow4h:{buyShare:fut,hours:4,endAt:iso(end)}};
  return {observedAt:at,startedAt:at,market,positioning:{BTC:pos},news:{filterVersion:1,risk:{status:'no-signal',reason:'fixture'}},etf:{stale:false,last:{flowUsd:0,date:'2026-12-04'}},sentiment:{date:at,value:long?80:20}};
}
test('early warning fires before price momentum; WAIT until other evidence',()=>{
 const d=fixture('long',false),a=analyzeMarket(d,config);assert.equal(a.positioning.BTC.status,'long-crowded');assert.equal(a.positioning.BTC.direction,'down');assert.equal(a.positioning.BTC.confirmed,false);assert.equal(a.decision.action,'WAIT');assert.equal(a.trendBenchmark.action,'WAIT');assert.equal(a.observations.find(x=>x.kind==='positioning-risk').direction,'down');assert.ok(!a.observations.some(x=>x.kind==='market-signal'||x.kind==='positioning-confirmed'));
});
test('flat price with spot/futures divergence can confirm both crowding scenarios',()=>{
 for(const [side,action,dir] of [['long','SELL','down'],['short','BUY','up']]){
   const a=analyzeMarket(fixture(side),config);assert.equal(a.positioning.BTC.confirmed,true);assert.equal(a.positioning.BTC.direction,dir);assert.equal(a.trendBenchmark.action,'WAIT');assert.equal(a.decision.action,action);assert.equal(a.decision.ruleVersion,2);assert.equal(a.observations.find(o=>o.kind==='market-signal').ruleVersion,2);assert.ok(a.observations.some(o=>o.kind==='positioning-confirmed'));
 }
});
test('no direction from funding/ratio alone, missing sources or stale OI',()=>{
 const d=fixture();d.positioning.BTC.oi.change4h=-1;assert.equal(analyzePositioning('BTC',d,config).direction,null);
 const e=fixture();e.positioning.BTC.funding=null;assert.equal(analyzePositioning('BTC',e,config).status,'unknown');
 const f=fixture();f.market.source='Coinbase BTC/USD';f.market.currency='USD';assert.equal(analyzePositioning('BTC',f,config).direction,null);
 const x=fixture();x.positioning.BTC.oi.at=iso(end-3*H);assert.equal(analyzePositioning('BTC',x,config).status,'unknown');
 const y=fixture();y.positioning.BTC.accounts.at=iso(end-H);assert.equal(analyzePositioning('BTC',y,config).direction,null);
 const z=fixture();z.positioning.BTC.funding.at=iso(now+H);assert.equal(analyzePositioning('BTC',z,config).direction,null);
});
test('SMT opposition vetoes confirmed route, news gate blocks BUY, ETH independent',()=>{
 const d=fixture();d.smt={version:1,asOf:iso(end),source:'Binance',currency:'USDT',status:'bullish'};const a=analyzeMarket(d,config);assert.equal(a.positioning.BTC.confirmed,false);assert.equal(a.decision.action,'WAIT');
 const e=fixture('short');e.news.risk.status='review';assert.equal(analyzeMarket(e,config).decision.action,'WAIT');
 const f=fixture();f.eth={...f.market,source:'Binance ETH/USDT'};f.positioning.ETH={...f.positioning.BTC,asset:'ETH',source:'Binance ETHUSDT perpetual'};assert.equal(analyzeMarket(f,config).observations.find(o=>o.kind==='positioning-risk'&&o.asset==='ETH').direction,'down');
});
test('raw OI quantity, comparable funding history, top/ratio and future rows excluded',async()=>{
 const settle=Date.parse('2026-12-05T08:00:00Z'),symbol='BTCUSDT';
 const raw={oi:Array.from({length:26},(_,i)=>({symbol,timestamp:end-(25-i)*H,sumOpenInterest:100+i,sumOpenInterestValue:(100+i)*1000})),
    accounts:[{symbol,timestamp:end,longAccount:'0.7',shortAccount:'0.3'}],
    top:[{symbol,timestamp:end,longAccount:'0.55',shortAccount:'0.45'}],
    history:Array.from({length:24},(_,i)=>({symbol,fundingTime:settle-(23-i)*8*H,fundingRate:'0.0001'})),
    premium:{symbol,time:now,lastFundingRate:'0.0003',nextFundingTime:settle+8*H},
    candles:Array.from({length:4},(_,i)=>[end-(4-i)*H,'100','101','99','100','1',end-(3-i)*H-1,'100',0,'0.5','60'])};
 raw.oi.push({symbol,timestamp:end+H,sumOpenInterest:1000000});
 const r=parsePositioning('BTC',raw,now);assert.equal(r.oi.quantity,125);assert.ok(Math.abs(r.oi.change4h-(125/121-1)*100)<1e-8);assert.ok(Math.abs(r.funding.normalized8h-.03)<1e-8);assert.equal(r.topPositions.longShare,.55);assert.equal(r.accounts.longShare,.7);assert.equal(r.futuresFlow4h.buyShare,.6);assert.ok(r.funding.baselineCount>=12);assert.ok(Math.abs(r.funding.baselineP90-.01)<1e-8);
 const bad=parsePositioning('BTC',{...raw,accounts:[{symbol,timestamp:end,longAccount:.7,shortAccount:.8}]},now);assert.equal(bad.accounts,null);
 const diag=[];const fetched=await positioningAgent('BTC',diag,now,async url=>url.includes('openInterestHist')?raw.oi:url.includes('globalLongShort')?raw.accounts:url.includes('topLongShort')?raw.top:url.includes('fundingRate?')?raw.history:url.includes('premiumIndex')?raw.premium:raw.candles);assert.deepEqual(fetched,r);assert.equal(diag.length,6);
});
test('trade idea uses positioning instead of requiring a price move; missing or changed window fails',()=>{
 const d=fixture('short'),context={observedAt:at,data:d,analysis:analyzeMarket(d,config)},input=normalizePlanInput({intent:'chcę kupić BTC teraz',mode:'spot',leverage:1,margin:100,risk:15});
 const market={...d.market,source:'Binance BTCUSDT spot',mode:'spot',asOf:at};
 const out=calculateTradePlan(input,market,context,config,now);assert.equal(out.status,'WARUNKI SPEŁNIONE');assert.ok(out.checks.every(c=>c.name!=='Kierunek 4h i SMA4'));
 assert.equal(calculateTradePlan(input,market,{...context,analysis:{positioning:{}}},config,now).status,'WAIT');
 const pos=context.analysis.positioning.BTC;const changed={...context,analysis:{...context.analysis,positioning:{BTC:{...pos,metrics:{...pos.metrics,flowEndAt:iso(end-H)}}}}};assert.equal(calculateTradePlan(input,market,changed,config,now).status,'WAIT');
 assert.equal(calculateTradePlan(input,{...market,source:'Coinbase BTC/USD',currency:'USD'},context,config,now).status,'WAIT');
});
test('audit preserves early signal versus confirmations and distinct rule versions',()=>{
 const d=fixture('long',false),a=analyzeMarket(d,config);
 const s={observedAt:at,data:d,analysis:a},other={observedAt:iso(now+4*H),data:{market:{...d.market,price:98,priceAt:iso(now+4*H)}}};
 const x=auditObservations([s,other],iso(now-H),iso(now+5*H),config);assert.equal(x.events.find(e=>e.kind==='positioning-risk').outcomes[4].result,'hit');
 const versions=[1,2].map(ruleVersion=>({...s,analysis:{...a,observations:[{...a.observations.find(o=>o.kind==='positioning-risk'),kind:'market-signal',ruleVersion}]}}));
 const v=auditObservations([...versions,other],iso(now-H),iso(now+5*H),config);assert.deepEqual(v.groups.filter(g=>g.kind==='market-signal'&&g.hours===4).map(g=>g.ruleVersion),[1,2]);
});
test('news reaction only for official timestamped publication and complete closed candles',()=>{
 const d=fixture(),t=end-3*H+15*60000;
 d.news.items=[{status:'unverified',datePrecision:'timestamp',date:iso(end-2*H),source:'rumor',title:'rumor',url:'https://example.com'},{status:'official',datePrecision:'day',date:iso(end-2*H),title:'day only'},{status:'official',datePrecision:'timestamp',date:iso(t),title:'issuer update',source:'issuer',url:'https://example.com'}];
 d.market.candles.find(c=>c.time===end-2*H).close=101;
 const r=analyzePositioning('BTC',d,config).newsReaction;
 assert.equal(r.title,'issuer update');
 assert.equal(r.from,iso(end-3*H));
 assert.equal(r.to,iso(end-H));
 assert.ok(Math.abs(r.changePct-1)<1e-8);
 d.market.candles=d.market.candles.filter(c=>c.time!==end-3*H);
 assert.equal(analyzePositioning('BTC',d,config).newsReaction,null);
});

test('OKX fallback uses matched own data, never mixes live flows and separates audit versions',async()=>{
 const {parseOkxPositioning}=await import('../agents/positioning.mjs');
 const {historyComparison}=await import('../core/history.mjs');
 const settled=end-4*H,instId='BTC-USDT-SWAP';
 const raw={oi:Array.from({length:26},(_,i)=>[String(end-(25-i)*H),'1000',String(100+i),'1000000']),accounts:[[String(end),'2.333333333333']],top:[[String(end),'1']],
 history:Array.from({length:24},(_,i)=>({instId,fundingTime:String(settled-(23-i)*8*H),realizedRate:'0.0001'})),
 funding:[{instId,ts:String(now),fundingTime:String(settled+8*H),prevFundingTime:String(settled),fundingRate:'0.0003'}],
 spot:Array.from({length:5},(_,i)=>[String(end-i*H),'58','42']),futures:Array.from({length:5},(_,i)=>[String(end-i*H),'42','58'])};
 const result=parseOkxPositioning('BTC',raw,now);assert.equal(result.source,'OKX BTC-USDT-SWAP');assert.ok(Math.abs(result.accounts.longShare-.7)<1e-8);assert.equal(result.oi.quantity,125);assert.ok(Math.abs(result.oi.change4h-(125/121-1)*100)<1e-8);assert.ok(Math.abs(result.funding.normalized8h-.03)<1e-8);assert.equal(result.spotFlow4h.buyShare,.42);assert.equal(result.futuresFlow4h.buyShare,.58);assert.equal(result.spotFlow4h.endAt,iso(end));
 const diag=[];const fetched=await positioningAgent('BTC',diag,now,async url=>{
  if(url.includes('binance.com'))throw new Error('HTTP 451');
  const data=url.includes('open-interest-history')?raw.oi:url.includes('long-short-account')?raw.accounts:url.includes('long-short-position')?raw.top:url.includes('funding-rate-history')?raw.history:url.includes('funding-rate?')?raw.funding:url.includes('taker-volume-contract')?raw.futures:raw.spot;return {code:'0',data};
 });assert.deepEqual(fetched,result);assert.equal(diag.filter(x=>x.status==='error').length,6);assert.equal(diag.filter(x=>x.status==='ok').length,7);
 const d=fixture();d.positioning.BTC=result;d.market.flow4h.buyShare=.90;
 const analysis=analyzeMarket(d,config);assert.equal(analysis.positioning.BTC.metrics.spotBuyShare,.42);assert.equal(analysis.positioning.BTC.confirmed,true);assert.equal(analysis.decision.ruleVersion,3);assert.equal(analysis.decision.action,'SELL');assert.equal(analysis.observations.find(x=>x.kind==='positioning-risk').ruleVersion,2);
 const bad={...d,positioning:{BTC:{...result,spotFlow4h:{...result.spotFlow4h,source:'Binance BTC/USDT'}}}};assert.equal(analyzeMarket(bad,config).decision.action,'WAIT');
 const badFunding=parseOkxPositioning('BTC',{...raw,history:[]},now);assert.equal(badFunding.funding,null);
 const model={from:'2021-01-01',toExclusive:'2026-12-05',createdAt:'2026-12-05T00:00:00Z',method:{accountShare:.60,oiGrowth4hPct:1.5,spotShare:.51}};assert.equal(historyComparison(model,d,analysis,config).status,'incompatible');
});
