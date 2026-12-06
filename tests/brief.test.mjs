import test from 'node:test';
import assert from 'node:assert/strict';
import {makeBriefData,buildCombinedReport,analysisPrompt} from '../core/brief.mjs';
import config from '../config.json' with {type:'json'};
import {summarizeWeek} from '../core/report.mjs';
const at='2026-12-05T14:00:00Z',now=Date.parse(at)+30*60000;
function payload(){return {snapshot:{observedAt:at,engineRevision:'test',data:{version:'1.7.0',market:{source:'Binance BTC/USDT',currency:'USDT',price:43000,priceAt:at,flow4h:{buyShare:.47,unit:'USDT'},candles:[{time:10,open:42000,close:43000}],secret:'do-not-include'},eth:{price:1315,priceAt:at},positioning:{BTC:{source:'Binance perpetual',oi:{quantity:100,at,change4h:3.3,unit:'BTC'},accounts:{longShare:.75,at}}},news:{items:[{source:'NSA',title:'Official advisory',url:'https://example.com/security?token=do-not-include',status:'official',excerpt:'do-not-include'}],risk:{status:'watch',reason:'Check primary source'}},diagnostics:[{name:'Binance',status:'ok',url:'https://example.com?token=do-not-include'}],password:'do-not-include'},analysis:{decision:{action:'WAIT',kind:'market-signal',ruleVersion:2,reasons:['Insufficient evidence']},historyComparison:{status:'small-sample',reason:'Small sample',sample:{episodes:12,first24:{down:5,up:7,none:0,ambiguous:0},byYear:{'2021':{episodes:12}},recent365:{episodes:0}}}}},history:[{at,price:43000}],historyModelReady:true,config:{apiKey:'do-not-include'},idea:{privateValue:'do-not-include'}};}

test('brief contains complete timestamps, source data, rules and history sample, not credentials or private inputs',()=>{const r=makeBriefData(payload(),now),t=JSON.stringify(r);assert.equal(r.stale,false);assert.equal(r.BTC.price,43000);assert.equal(r.BTC.currency,'USDT');assert.equal(r.positioning.BTC.oi.change4h,3.3);assert.equal(r.positioning.BTC.accounts.longShare,.75);assert.equal(r.ETH.price,1315);assert.equal(r.history.status,'small-sample');assert.equal(r.history.sample.episodes,12);assert.equal(r.panelDecision.action,'WAIT');assert.equal(r.news.items[0].url,'https://example.com/security');assert.equal(t.includes('do-not-include'),false);assert.match(analysisPrompt,/nie wymyślaj procentów/);});
test('stale and missing data are explicit and a missing snapshot has no brief',()=>{let p=payload();const r=makeBriefData(p,Date.parse(at)+90*60000+1);assert.equal(r.stale,true);assert.equal(r.BTC.stale,true);p.snapshot.data.market=null;const m=makeBriefData(p,now);assert.equal(m.BTC,null);assert.equal(m.stale,true);assert.equal(m.ETF,null);assert.equal(makeBriefData({},now),null);});
test('historical data cannot masquerade as fresh model, no fake percentages added',()=>{const p=payload();p.snapshot.analysis.historyComparison=null;p.historyModelReady=false;const r=makeBriefData(p,now);assert.equal(r.history,null);assert.equal(r.historyModelReady,false);assert.equal(r.derivatives.aggregate,null);});

test('one combined report contains current analysis and full individually measurable audit evidence',()=>{
 const first='2026-12-03T08:00:00Z',last='2026-12-03T12:00:00Z',end='2026-12-03T13:00:00Z',from='2026-11-26T13:00:00Z';
 const snap=(time,price)=>{const s=payload().snapshot; s.observedAt=time;s.data.observedAt=time;s.data.market.price=price;s.data.market.priceAt=time;s.analysis.version=1;s.analysis.observations=[];return s;};
 const a=snap(first,40000),b=snap(last,42000);
 a.analysis.observations=[{kind:'positioning-risk',ruleVersion:1,asset:'BTC',direction:'up',source:a.data.market.source,currency:'USDT',price:40000,priceAt:first,recordedAt:first}];
 const carry=snap('2026-11-25T13:00:00Z',39000);
 const rows=[a,b],w={snapshot:b,rows,carry:[carry],from,to:end,alerts:[],reports:[],historyModelReady:false};
 const result=buildCombinedReport(w,config,Date.parse(end)),raw=summarizeWeek(rows,[],[],from,end,config,[carry]);
 assert.equal(result.current.BTC.price,42000);assert.equal(result.summary.observations,2);
 assert.deepEqual(result.summary.signalAudit.groups,raw.signalAudit.groups);
 assert.equal(result.summary.signalAudit.eventCount,1);assert.equal(result.summary.signalAudit.outcomeCount,3);
 const table=result.evidence.outcomes,row=Object.fromEntries(table.columns.map((k,i)=>[k,table.rows[0][i]]));
 assert.equal(row.horizonHours,4);assert.equal(row.result,'hit');assert.equal(row.outcomePrice,42000);
 assert.equal(result.evidence.timeline.rows.length,3);assert.equal(result.evidence.timeline.rows[0].at(-1),true);
 assert.equal(result.summary.plannedReadingsAt30min,336);assert.match(result.instructions,/Audyt ostatnich 7 dni/);
 assert.equal(JSON.stringify(result).includes('do-not-include'),false);
});
test('new installation has no invented audit results',()=>{
 const w={snapshot:null,rows:[],carry:[],from:'2026-11-28T00:00:00Z',to:'2026-12-05T00:00:00Z'};
 const r=buildCombinedReport(w,config,now);assert.equal(r.current,null);assert.equal(r.summary.observations,0);assert.equal(r.summary.signalAudit.outcomeCount,0);assert.equal(r.summary.priceChange,null);
});
