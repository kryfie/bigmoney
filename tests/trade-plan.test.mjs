import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseIntent,normalizePlanInput,calculateTradePlan} from '../core/trade-plan.mjs';
import {fetchTradeMarket} from '../agents/trade-market.mjs';
const current=JSON.parse(readFileSync(new URL('../config.json',import.meta.url)));
const cfg={...current,positioning:undefined};
const H=3600000,now=Date.parse('2026-12-05T12:15:00Z'),end=Math.floor(now/H)*H,iso=t=>new Date(t).toISOString();
const raw={intent:'Chcę kupić BTC teraz',mode:'perpetual',leverage:3,margin:100,risk:15,liquidationPrice:85};
const fixture=(short=false)=>({source:'fixture',mode:'perpetual',currency:'USDT',price:short?97:103,priceAt:iso(now),asOf:iso(now),markPrice:short?97:103,fundingRate:.0001,flow4h:{buyShare:short?.4:.6,hours:4,endAt:iso(end)},candles:Array.from({length:48},(_,i)=>({time:end-(48-i)*H,open:100,close:i>=44?(short?98:102):100,high:i<24?125:i>=44?102:101,low:i<24?75:i>=44?98:99}))});
const context={observedAt:iso(now),data:{news:{filterVersion:1,risk:{status:'no-signal',reason:'fixture'}},etf:{stale:false,last:{flowUsd:0,date:'2026-12-04'}}},analysis:{decision:{action:'WAIT'}}};
test('limited Polish intent, no ambiguous directions',()=>{
  assert.deepEqual(parseIntent('Chcę kupić BTC teraz'),{asset:'BTC',direction:'long'});
  assert.deepEqual(parseIntent('Short ETH'),{asset:'ETH',direction:'short'});
  for(const s of ['nie kupuj BTC','kup BTC lub ETH','kup i short BTC','sprzedaj ETH','BTC','chcę kupić BTC?'])assert.ok(parseIntent(s).error);
  assert.ok(normalizePlanInput({...raw,leverage:11}).error);
  assert.ok(normalizePlanInput({...raw,mode:'spot',leverage:3}).error);
  assert.ok(normalizePlanInput({...raw,risk:101}).error);
  assert.ok(normalizePlanInput({...raw,mode:'spot',leverage:1,intent:'short BTC'}).error);
});
test('long SL/TP, cost-adjusted loss and leverage ceiling',()=>{
 const input=normalizePlanInput(raw),out=calculateTradePlan(input,fixture(),context,cfg,now),p=out.plan;
 assert.ok(p.stop<103&&p.target>103&&p.rr>2);
 assert.equal(p.chosen.leverage,3);
 assert.equal(p.variants.length,10);
 assert.ok(Math.abs(p.variants[9].estimatedLoss-10*p.variants[0].estimatedLoss)<1e-8);
 assert.equal(p.maxBudgetLeverage,2);
 assert.equal(out.status,'WAIT');
 assert.equal(p.chosen.withinBudget,false);
 const spot=calculateTradePlan(normalizePlanInput({...raw,mode:'spot',leverage:1}),{...fixture(),mode:'spot'},context,cfg,now);
 assert.equal(spot.plan.variants.length,1);
});
test('short geometry and check missing liquidation',()=>{
 const input=normalizePlanInput({...raw,intent:'short ETH',leverage:1,liquidationPrice:null});
 const out=calculateTradePlan(input,fixture(true),context,cfg,now);
 assert.ok(out.plan.stop>97&&out.plan.target<97);
 assert.equal(out.plan.liquidationCheck,'unknown');
 assert.equal(out.status,'WAIT');
 const near=calculateTradePlan({...input,liquidationPrice:out.plan.stop+.01},fixture(true),context,cfg,now);
 assert.equal(near.plan.liquidationCheck,'too-close');
});
test('missing/stale prices, gaps, no target and stale context fail closed',()=>{
 const i=normalizePlanInput(raw),m=fixture();
 for(const x of [null,{...m,priceAt:iso(now-301000)},{...m,candles:m.candles.slice(1)},{...m,mode:'spot'}]){
   const r=calculateTradePlan(i,x,context,cfg,now);assert.equal(r.status,'WAIT');assert.equal(r.plan,null);
 }
 const noTP=calculateTradePlan(i,{...m,candles:m.candles.map(c=>({...c,high:102}))},context,cfg,now);
 assert.equal(noTP.plan.target,null);
 assert.equal(noTP.status,'WAIT');
 assert.equal(calculateTradePlan({...i,leverage:1},m,null,cfg,now).status,'WAIT');
});
test('all rule checks pass for synthetic fixture only; liquidation and missing mark fail',()=>{
 const i=normalizePlanInput({...raw,leverage:1});
 assert.equal(calculateTradePlan(i,fixture(),context,cfg,now).status,'WARUNKI SPEŁNIONE');
 assert.equal(calculateTradePlan(i,{...fixture(),markPrice:null},context,cfg,now).status,'WAIT');
 assert.equal(calculateTradePlan({...i,liquidationPrice:null},fixture(),context,cfg,now).status,'WAIT');
});
test('read-only provider correctly separates spot vs perpetual and does not invent fallback',async()=>{
 const fetcher=async url=>{
   if(url.includes('ticker'))return {lastPrice:'103',closeTime:now,priceChangePercent:'2'};
   if(url.includes('premiumIndex'))return {markPrice:'102.9',time:now,lastFundingRate:'0.0001',nextFundingTime:end+8*H};
   if(url.includes('klines'))return Array.from({length:48},(_,i)=>[end-(48-i)*H,'100','103','99','102','1',end-(47-i)*H-1,'100',0,'0.5','60']);
   throw Error('unexpected');
 };
 for(const mode of ['spot','perpetual']){
   const diag=[],m=await fetchTradeMarket('BTC',mode,diag,now,fetcher);
   assert.equal(m.mode,mode);assert.equal(m.candles.length,48);assert.equal(m.flow4h.buyShare,.6);assert.ok(diag.every(d=>d.status==='ok'));
   if(mode==='perpetual')assert.equal(m.markPrice,102.9);
 }
 const urls=[];const m=await fetchTradeMarket('ETH','perpetual',[],now,async url=>{urls.push(url);throw Error('offline');});
 assert.equal(m,null);assert.ok(urls.every(u=>u.includes('fapi.binance.com')));
});
