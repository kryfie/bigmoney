import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeMarket} from '../core/intelligence.mjs';
import {auditObservations} from '../core/observations.mjs';
import current from '../config.json' with {type:'json'};
const cfg={...current,positioning:undefined};

const H=3600000,now=Date.parse('2026-12-05T12:15:00Z'),at=new Date(now).toISOString(),end=Math.floor(now/H)*H;
function fixture(dir='up'){
  const c=Array.from({length:48},(_,i)=>{
    const x=i<24?50000:i<44?41500:dir==='up'?41500+(i-44)*160:42500-(i-44)*300;
    const close=i<44?x:dir==='up'?x+150:x-250;
    return {time:end-(48-i)*H,open:x,close,high:Math.max(x,close)+15,low:Math.min(x,close)-15};
  });
  const price=c.at(-1).close+(dir==='up'?100:-100);
  return {observedAt:at,startedAt:at,market:{source:'Binance BTC/USDT',currency:'USDT',price,priceAt:at,change24h:-3,candles:c,flow4h:{buyShare:dir==='up'?.58:.42,endAt:new Date(end).toISOString(),hours:4}},
    etf:{source:'test',last:{date:'2026-12-04',flowUsd:100000000},stale:false},news:{filterVersion:1,risk:{status:'no-signal',reason:'OK'},available:6,total:6}};
}
test('ETF partial data remains visible with last complete session, without enabling BUY',()=>{
  const d=fixture();
  d.etf={source:'CryptoETF.today',stale:true,provisional:true,last:{date:'2026-12-04',flowUsd:-535700000,provisional:true},rows:[{date:'2026-12-03',flowUsd:-715600000}]};
  for(const config of [cfg,current]){
    const a=analyzeMarket(d,config),q=a.questions.find(x=>x.title==='Gdzie przepływa kapitał?');
    assert.match(q.body,/535,7 mln USD/);assert.match(q.body,/2026-12-04, CryptoETF.today/);
    assert.match(q.body,/Wstępny wynik/);assert.match(q.body,/Ostatnia pełna sesja: .*715,6 mln USD.*2026-12-03/);
    assert.equal(q.status,'unknown');assert.equal(a.decision.checks.buy.find(x=>x.label.includes('ETF')).pass,false);
  }
});
test('ETF message distinguishes missing, stale and complete data',()=>{
  const d=fixture();
  const capital=()=>analyzeMarket(d,cfg).questions.find(x=>x.title==='Gdzie przepływa kapitał?');
  assert.match(capital().body,/\+100 mln USD/);assert.equal(capital().status,'positive');
  d.etf.stale=true;assert.match(capital().body,/Odczyt nieaktualny/);assert.equal(capital().status,'unknown');
  d.etf=null;assert.match(capital().body,/Brak odczytu ETF/);assert.equal(capital().status,'unknown');
});
test('BUY is an independent signal, with retained R/R and no paper holdings',()=>{
  const a=analyzeMarket(fixture(),cfg);assert.equal(a.decision.action,'BUY');assert.equal(a.questions.length,5);assert.ok(a.decision.reference.rr>=2);assert.equal(a.paper,undefined);assert.equal(a.trade,undefined);assert.equal(a.observations.find(o=>o.kind==='market-signal').direction,'up');
});
test('SELL is based on bearish spot and price, without a prior position or news alone',()=>{
  const d=fixture('down'),a=analyzeMarket(d,cfg);assert.equal(a.decision.action,'SELL');assert.equal(a.observations.find(o=>o.kind==='market-signal').direction,'down');
  const x=fixture();x.news.risk.status='review';assert.equal(analyzeMarket(x,cfg).decision.action,'WAIT');
});
test('WAIT does not predict direction; stale price/candle gap/mismatched spot fail closed',()=>{
  let d=fixture();d.market.priceAt='2026-12-04T00:00:00Z';let a=analyzeMarket(d,cfg);assert.equal(a.decision.action,'WAIT');assert.equal(a.observations.length,0);
  d=fixture();d.market.candles.pop();assert.equal(analyzeMarket(d,cfg).decision.action,'WAIT');
  d=fixture();d.market.flow4h.source='OKX Spot BTC';assert.equal(analyzeMarket(d,cfg).decision.action,'WAIT');
  d=fixture();d.etf.stale=true;assert.equal(analyzeMarket(d,cfg).decision.action,'WAIT');
  assert.equal(analyzeMarket({observedAt:at},cfg).questions.length,5);
});
test('WAIT has no directional market-signal but independent momentum is kept',()=>{
  const d=fixture();d.news.risk.status='unknown';const a=analyzeMarket(d,cfg);
  assert.equal(a.decision.action,'WAIT');assert.ok(a.observations.some(x=>x.kind==='momentum-4h'));assert.ok(a.observations.every(x=>x.kind!=='market-signal'));
});
const row=(time,price,analysis=null,source='Binance BTC/USDT',currency='USDT')=>{
  const observedAt=new Date(time).toISOString();return {observedAt,analysis,data:{market:{source,currency,price,priceAt:observedAt}}};
};
function signal(time,price,dir='up'){
  const at=new Date(time).toISOString();return {version:1,decision:{action:dir==='up'?'BUY':'SELL'},observations:[{kind:'market-signal',asset:'BTC',direction:dir,source:'Binance BTC/USDT',currency:'USDT',price,priceAt:at,recordedAt:at,ruleVersion:1}]};
}
test('audit measures actual 4/24/72h quote outcomes, not stale or mixed currencies',()=>{
  const rows=[row(now,100,signal(now,100)),row(now+15*60000,101,signal(now+15*60000,101)),row(now+4*H-60000,99),row(now+4*H+60000,120,null,'Coinbase BTC/USD (fallback)','USD'),row(now+4*H+5*60000,102),row(now+24*H,98),row(now+72*H,100)];
  const a=auditObservations(rows,new Date(now-H).toISOString(),new Date(now+73*H).toISOString(),cfg);
  assert.equal(a.events.length,1);const o=a.events[0].outcomes;
  assert.equal(o[4].result,'hit');assert.equal(o[24].result,'miss');assert.equal(o[72].result,'flat');assert.equal(o[4].actualHours,4+5/60);
  assert.equal(a.decisionCounts.BUY,2);
});
test('outcomes remain pending before deadline and missing after gap; carries in previous week',()=>{
  const rows=[row(now,100,signal(now,100,'down')),row(now+4*H,95)];
  let a=auditObservations(rows,new Date(now+2*H).toISOString(),new Date(now+5*H).toISOString(),cfg);
  assert.equal(a.events[0].carryIn,true);assert.equal(a.events[0].outcomes[4].result,'hit');assert.equal(a.events[0].outcomes[24],undefined);
  a=auditObservations(rows,new Date(now-H).toISOString(),new Date(now+25*H).toISOString(),cfg);assert.equal(a.events[0].outcomes[24].status,'pending');
  a=auditObservations(rows,new Date(now-H).toISOString(),new Date(now+26*H).toISOString(),cfg);assert.equal(a.events[0].outcomes[24].status,'missing');assert.equal(a.events[0].outcomes[72].status,'pending');
});
test('legacy paper snapshots are not reinterpreted as new market signals',()=>{
  const r=row(now,100);r.decision={action:'BUY'};r.paper={cash:3200};const a=auditObservations([r],new Date(now-H).toISOString(),new Date(now+H).toISOString(),cfg);
  assert.equal(a.events.length,0);assert.equal(a.decisionCounts.BUY,0);
});
