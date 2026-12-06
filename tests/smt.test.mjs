import test from 'node:test';
import assert from 'node:assert/strict';
import {comparePair,pearson,smtAudit} from '../core/smt.mjs';
import {coinbaseCandles,okxCandles,ethAgent} from '../agents/eth.mjs';
import {summarizeWeek} from '../core/report.mjs';
import cfg from '../config.json' with {type:'json'};

const H=3600000,now=Date.parse('2026-12-05T13:20:00Z'),end=Math.floor(now/H)*H,at=new Date(end).toISOString();
const prices=Array.from({length:28},(_,i)=>100+Math.sin(i)*2+(i%3)*.4);
function fixture(){
  const market=(asset,scale)=>({source:'Binance '+asset+'/USDT',currency:'USDT',candles:prices.map((x,i)=>({time:end-(28-i)*H,open:x*scale,close:x*scale,low:(x-.2)*scale,high:(x+.2)*scale}))});
  return [market('BTC',400),market('ETH',12)];
}
function adhere(a){
  const first=a.candles.slice(0,24),min=Math.min(...first.map(x=>x.low)),max=Math.max(...first.map(x=>x.high));
  for(const c of a.candles.slice(24)){c.low=Math.max(c.low,min);c.high=Math.min(c.high,max);c.open=c.close=Math.max(c.low,Math.min(c.high,c.close));}
  return {min,max};
}
test('SMT aligns same venue hourly closes; ratio and correlation use actual returns',()=>{
  const [b,e]=fixture();adhere(b);adhere(e);const p=comparePair(b,e,now,cfg);
  assert.equal(p.status,'none');assert.ok(p.correlation>.99);assert.ok(Math.abs(p.relative24h)<1e-8);assert.ok(Math.abs(p.ethBtcRatio-.03)<1e-9);assert.equal(p.asOf,at);
  assert.equal(pearson([1,1],[2,3]),null);
});
test('bullish: one new low beyond margin, other holds; bearish: one new high',()=>{
  let [b,e]=fixture();const vb=adhere(b);adhere(e);b.candles.at(-1).low=vb.min*.99;
  let p=comparePair(b,e,now,cfg);assert.equal(p.status,'bullish');assert.equal(p.brokenBy,'BTC');
  [b,e]=fixture();adhere(b);const ve=adhere(e);e.candles.at(-1).high=ve.max*1.01;
  p=comparePair(b,e,now,cfg);assert.equal(p.status,'bearish');assert.equal(p.brokenBy,'ETH');
});
test('both break same low is not SMT; tiny break on other is not held',()=>{
  const [b,e]=fixture();const vb=adhere(b),ve=adhere(e);b.candles.at(-1).low=vb.min*.99;e.candles.at(-1).low=ve.min*.99;
  assert.equal(comparePair(b,e,now,cfg).status,'none');
  e.candles.at(-1).low=ve.min*.9999;assert.equal(comparePair(b,e,now,cfg).status,'none');
});
test('mixed high and low divergence is not directional',()=>{
  const [b,e]=fixture();const vb=adhere(b),ve=adhere(e);b.candles.at(-1).low=vb.min*.99;e.candles.at(-1).high=ve.max*1.01;
  assert.equal(comparePair(b,e,now,cfg).status,'mixed');
});
test('missing candles, duplicate timestamp, mixed sources, unfinished candle fail closed',()=>{
  let [b,e]=fixture();e.candles.pop();assert.equal(comparePair(b,e,now,cfg).status,'unknown');
  [b,e]=fixture();e.candles.push({...e.candles[12]});assert.equal(comparePair(b,e,now,cfg).status,'unknown');
  [b,e]=fixture();e.source='Coinbase ETH/USD (fallback)';e.currency='USD';assert.equal(comparePair(b,e,now,cfg).status,'unknown');
  [b,e]=fixture();e.candles.push({...e.candles.at(-1),time:end,close:999999,high:999999});assert.equal(comparePair(b,e,now,cfg).status,comparePair(b,{...e,candles:e.candles.slice(0,-1)},now,cfg).status);
});
test('weak correlation rejects directional interpretation; flat prices have undefined correlation',()=>{
  const [b,e]=fixture();e.candles.forEach((c,i)=>{const x=(200-prices[i])*12;c.open=c.close=x;c.low=x-3;c.high=x+3;});
  assert.equal(comparePair(b,e,now,cfg).status,'weak-correlation');
  e.candles.forEach(c=>{c.open=c.close=c.high=c.low=1000;});assert.equal(comparePair(b,e,now,cfg).status,'weak-correlation');
});
test('Coinbase and OKX parse closed candles only',()=>{
  assert.equal(coinbaseCandles([[end/1000,9,11,10,10],[end/1000-3600,9,11,10,10]],now).length,1);
  assert.equal(okxCandles([[String(end),'10','11','9','10','0','0','0','0'],[String(end-H),'10','11','9','10','0','0','0','1']],now).length,1);
});
test('ETH agent prefers BTC venue; never blends venue on failure',async()=>{
  const [b]=fixture(),diag=[];
  const e=await ethAgent(diag,now,b,async url=>{
    if(url.includes('ticker'))return {lastPrice:'1284.65',closeTime:now,priceChangePercent:'-10'};
    return [[end-H,'1284','1300','1260','1280','10',end-1,'10000','20','5','5000']];
  });
  assert.equal(e.source,'Binance ETH/USDT');assert.equal(e.price,1284.65);assert.ok(diag.every(d=>d.status==='ok'));
  const gone=await ethAgent([],now,b,async()=>{throw new Error('test outage')});assert.equal(gone,null);
});
test('weekly audit deduplicates per hour and attaches actual later closes, not missing guesses',()=>{
  const [b,e]=fixture();const br=adhere(b);adhere(e);b.candles.at(-1).low=br.min*.99;
  const p=comparePair(b,e,now,cfg),later={...p,asOf:new Date(end+4*H).toISOString(),status:'none',btc:{...p.btc,close:p.btc.close*1.02},eth:{...p.eth,close:p.eth.close*.99}};
  const row=(smt,observedAt)=>({observedAt,data:{smt,market:null}});
  const rows=[row(p,new Date(end+10*60000).toISOString()),row(p,new Date(end+40*60000).toISOString()),row(later,new Date(end+4*H+10*60000).toISOString())];
  const from=new Date(end-7*86400000).toISOString(),to=new Date(end+5*H).toISOString();
  const a=smtAudit(rows,from,to);assert.equal(a.events.length,1);assert.equal(a.outcomesAvailable,1);assert.ok(Math.abs(a.events[0].outcome4h.btcPct-2)<1e-9);assert.ok(Math.abs(a.events[0].outcome4h.ethPct+1)<1e-9);
  assert.equal(smtAudit(rows.slice(0,2),from,to).events[0].outcome4h,null);
  assert.ok(summarizeWeek(rows,[],[],from,to,cfg).smtAudit);
});
