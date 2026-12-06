import test from 'node:test';
import assert from 'node:assert/strict';
import {parseGate,parseBitget,secondaryPositioningAgent} from '../agents/secondary.mjs';
import {analyzeMarket} from '../core/intelligence.mjs';
import {makeBriefData,buildCombinedReport} from '../core/brief.mjs';
import config from '../config.json' with {type:'json'};

const H=3600000, end=Date.parse('2026-12-06T16:00:00Z'),now=end+1800000,iso=t=>new Date(t).toISOString();
const gateRaw=(asset='BTC')=>({stats:Array.from({length:26},(_,i)=>({time:(end-i*H)/1000,open_interest:String(1000+i*10),lsr_account:2,top_lsr_size:'0.9',open_interest_usd:999999+i})),contract:{name:asset+'_USDT',funding_rate_indicative:'-0.00004',funding_interval:14400,funding_next_apply:(end+4*H)/1000}});
const bitgetRaw=(asset='BTC')=>{
 const r=data=>({code:'00000',requestTime:now,data}),symbol=asset+'USDT';
 return {oi:r({list:Array.from({length:26},(_,i)=>({symbol,timestamp:String(end-i*H),oneSideOpenInterest:String(1000+i*10),openInterest:'999999'}))}),
 accounts:r([{ts:String(end),longRatio:'0.75',shortRatio:'0.25'}]),funding:r([{symbol,fundingRate:'-0.00004',fundingRateInterval:'4',nextUpdate:String(end+4*H)}])};
};
test('Gate contract OI (not USD), accounts and top position ratios, funding normalized for both assets',()=>{
 for(const a of ['BTC','ETH']){
  const x=parseGate(a,gateRaw(a),now);
  assert.equal(x.source,'Gate '+a+'_USDT perpetual');assert.equal(x.venue,'Gate');
  assert.equal(x.oi.unit,'contracts');assert.equal(x.oi.quantity,1000);assert.equal(x.accounts.longShare,2/3);
  assert.equal(x.oi.change4h,(1000/1040-1)*100);assert.equal(x.oi.change24h,(1000/1240-1)*100);
  assert.equal(x.topPositions.longShare,.9/1.9);assert.equal(x.funding.normalized8h,-.008);
  assert.equal(x.funding.kind,'indicative-received');
 }
});
test('Gate rejects wrong contract, gaps, duplicate/future/stale timestamps and bad funding',()=>{
 let r=gateRaw();r.contract.name='ETH_USDT';assert.equal(parseGate('BTC',r,now).oi,null);
 r=gateRaw();r.stats.splice(4,1);assert.equal(parseGate('BTC',r,now).oi.change4h,null);
 r=gateRaw();r.stats.push(r.stats[0]);assert.equal(parseGate('BTC',r,now).oi,null);
 r=gateRaw();r.stats=r.stats.slice(2);r.contract.funding_interval=0;let x=parseGate('BTC',r,now);assert.equal(x.oi,null);assert.equal(x.accounts,null);assert.equal(x.funding,null);
 r=gateRaw();r.stats[0].lsr_account=true;r.stats[1].lsr_account=' ';x=parseGate('BTC',r,now);assert.equal(x.accounts,null);
 r=gateRaw();r.contract.funding_next_apply=end/1000;assert.equal(parseGate('BTC',r,now).funding,null);
 r=gateRaw();assert.equal(parseGate('BTC',r,now,now-6*60000).funding,null);
});
test('Bitget exact hourly OI, never mixes one-sided and total units; rejects stale/invalid values',()=>{
 const x=parseBitget('BTC',bitgetRaw(),now);assert.equal(x.venue,'Bitget');assert.equal(x.accounts.longShare,.75);assert.equal(x.oi.quantity,1000);assert.equal(x.oi.change4h,(1000/1040-1)*100);assert.equal(x.funding.normalized8h,-.008);
 const r=bitgetRaw();delete r.oi.data.list[4].oneSideOpenInterest;r.accounts.data[0].shortRatio='0.5';r.funding.requestTime=now-6*60000;
 const y=parseBitget('BTC',r,now);assert.equal(y.oi.change4h,null);assert.equal(y.accounts,null);assert.equal(y.funding,null);
});
function mockFetch(url,gateBlocked=false,bitgetBlocked=false){
 const a=url.includes('ETH')?'ETH':'BTC';
 if(url.includes('gateio.ws')){
  if(gateBlocked)throw Error('HTTP 403');
  return url.includes('/contract_stats')?gateRaw(a).stats:gateRaw(a).contract;
 }
 if(url.includes('bitget.com')){
  if(bitgetBlocked)throw Error('HTTP 403');
  const r=bitgetRaw(a);
  return url.includes('open-interest-history')?r.oi:url.includes('futures-long-short')?r.accounts:r.funding;
 }
 throw Error('unexpected URL');
}
test('Gate preferred, Bitget read-only fallback for blocked assets, rate limit respected',async()=>{
 let urls=[],diag=[],waits=[];
 const good=await secondaryPositioningAgent(diag,now,async url=>{urls.push(url);return mockFetch(url);});
 assert.equal(good.BTC.venue,'Gate');assert.equal(good.ETH.venue,'Gate');assert.equal(urls.length,4);assert.ok(urls.every(u=>u.includes('gateio.ws')));
 urls=[];diag=[];
 const fallback=await secondaryPositioningAgent(diag,now,async url=>{urls.push(url);return mockFetch(url,url.includes('BTC'));},ms=>{waits.push(ms);});
 assert.equal(fallback.BTC.venue,'Bitget');assert.equal(fallback.ETH.venue,'Gate');assert.equal(urls.length,7);assert.equal(waits.length,0);
 const both=await secondaryPositioningAgent([],now,async url=>mockFetch(url,true),ms=>{waits.push(ms);});
 assert.equal(both.BTC.venue,'Bitget');assert.equal(both.ETH.venue,'Bitget');assert.deepEqual(waits,[1100]);
 const broken=await secondaryPositioningAgent([],now,async url=>mockFetch(url,true,true),()=>{});
 assert.equal(broken.BTC.venue,'Gate');assert.equal(broken.BTC.accounts,null);
});
function fixture(){
 const at=iso(now),hour=iso(end);
 return {version:'1.8.6',observedAt:at,startedAt:at,market:{price:100,priceAt:at,source:'Binance BTC/USDT',currency:'USDT',change24h:2,
 candles:Array.from({length:48},(_,i)=>({time:end-(48-i)*H,open:100,close:100,high:110,low:90})),flow4h:{buyShare:.5,hours:4,endAt:hour}},
 positioning:{BTC:{asset:'BTC',version:1,source:'OKX BTC-USDT-SWAP',collectedAt:at,accounts:{longShare:.7,at:hour},oi:{unit:'BTC',quantity:100,at:hour,change4h:-2,change24h:-3},funding:{normalized8h:-.005,at,baselineCount:21,baselineP10:-.01,baselineP90:.01,intervalHours:8}}},
 secondary:{BTC:parseGate('BTC',gateRaw(),now)},diagnostics:[]};
}
test('Comparison keeps correct venue and checks timestamps; unchanged signals',()=>{
 const d=fixture(),base=analyzeMarket(d,config),c=base.positioning.BTC.comparison;
 assert.equal(c.secondaryVenue,'Gate');assert.equal(c.status,'aligned');assert.equal(c.secondary.longShare,2/3);assert.equal(c.secondary.topLongShare,.9/1.9);assert.equal(c.bybit,undefined);
 d.secondary.BTC.accounts.longShare=.58;let q=analyzeMarket(d,config).positioning.BTC.comparison;assert.equal(q.status,'mixed');
 d.secondary.BTC.oi.at=iso(end-H);q=analyzeMarket(d,config).positioning.BTC.comparison;assert.equal(q.status,'partial');
 d.secondary.BTC.collectedAt=iso(now-30*60000);q=analyzeMarket(d,config).positioning.BTC.comparison;assert.equal(q.status,'unavailable');
 d.secondary.BTC=parseBitget('BTC',bitgetRaw(),now);let b=analyzeMarket(d,config);assert.equal(b.positioning.BTC.comparison.secondaryVenue,'Bitget');
 assert.deepEqual(b.decision,base.decision);assert.deepEqual(b.observations,base.observations);
 d.secondary.BTC=null;b=analyzeMarket(d,config);assert.deepEqual(b.decision,base.decision);assert.deepEqual(b.observations,base.observations);
});
test('Report preserves individual source labels and old Bybit columns without mixing',()=>{
 const d=fixture(),a=analyzeMarket(d,config),s={observedAt:d.observedAt,data:d,analysis:a};
 const r=makeBriefData({snapshot:s},now);assert.equal(r.positioning.BTC.comparison.secondaryVenue,'Gate');assert.equal(r.positioning.BTC.comparison.secondary.longShare,2/3);
 const old=structuredClone(s);old.observedAt=iso(now-H);old.analysis.positioning.BTC.comparison={status:'aligned',bybitSource:'Bybit BTCUSDT perpetual',bybit:{longShare:.73}};
 const w=buildCombinedReport({snapshot:s,rows:[old,s],from:iso(now-7*24*H),to:iso(now),historyModelReady:false},config,now);
 const {columns,rows}=w.evidence.timeline, col=k=>columns.indexOf('BTC_'+k);
 assert.equal(rows[0][col('secondary_longShare')],null);assert.equal(rows[0][col('bybit_longShare')],.73);
 assert.equal(rows[1][col('bybit_longShare')],null);assert.equal(rows[1][col('secondary_longShare')],2/3);
 assert.equal(rows[1][col('secondaryVenue')],'Gate');assert.ok(rows.every(r=>r.length===columns.length));
 assert.equal(w.summary.venueComparison.BTC.bySource.Bybit.aligned,1);assert.equal(w.summary.venueComparison.BTC.bySource.Gate.aligned,1);
});
