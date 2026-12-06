import test from 'node:test';
import assert from 'node:assert/strict';
import {validHistoryModel,historyComparison} from '../core/history.mjs';
import cfg from '../config.json' with {type:'json'};
const D=86400000,now=Date.parse('2026-12-05T12:15:00Z'),at=new Date(now).toISOString(),from='2021-01-01',to='2026-12-05',days=(Date.parse(to)-Date.parse(from))/D;
const stats=(n)=>({episodes:n,first4:{down:n,up:0,none:0,ambiguous:0},first24:{down:n,up:0,none:0,ambiguous:0},deep24:0});
function model(n=60){
 const years={'2023':stats(n/3),'2024':stats(n/3),'2026':stats(n/3)};
 const c={...stats(n),byYear:years,recent365:stats(n/3)};
 return {schema:1,kind:'btc-archive-cohorts',source:'Binance Data Vision / BTCUSDT spot + USD-M metrics',createdAt:'2026-12-05T11:00:00Z',from,toExclusive:to,days,hoursMatched:days*23,hoursConsidered:days*24,coverage:23/24,method:{oiGrowth4hPct:1.5,accountShare:.60,spotShare:.51,barrierPct:3.5,deepPct:6.3,regimePct:10,minEpisodes:50,minYears:3,metricsDelayMinutes:10,fundingIncluded:false},cohorts:Object.fromEntries(['long','short'].flatMap(s=>['all','crash','normal','rally'].map(r=>[s+':'+r,c])))};
}
const d={observedAt:at,market:{price:43000,source:'Binance BTC/USDT',currency:'USDT',change24h:-16}},a={positioning:{BTC:{metrics:{longShare:.75,oiChange4h:3.3,spotBuyShare:.47}}}};
test('history validation and bad totals',()=>{const m=model();assert.equal(validHistoryModel(m,now),true);assert.equal(validHistoryModel({...m,coverage:.99},now),false);assert.equal(validHistoryModel({...m,days:20},now),false);assert.equal(validHistoryModel({...m,createdAt:'2026-12-06T00:00:00Z'},now),false);const bad=model();bad.cohorts['long:crash']={...bad.cohorts['long:crash'],first24:{down:100,up:0,none:0,ambiguous:0}};assert.equal(validHistoryModel(bad,now),false);});
test('crash matching, level arithmetic and insufficient sample',()=>{const x=historyComparison(model(),d,a,cfg);assert.equal(x.regime,'crash');assert.equal(x.side,'long');assert.equal(x.status,'descriptive');assert.equal(x.sample.episodes,60);assert.equal(x.levels.down,41495);assert.equal(historyComparison(model(12),d,a,cfg).status,'small-sample');});
test('no lookahead, no mixing venues, no stale archive or changed thresholds',()=>{assert.equal(historyComparison(null,d,a,cfg).status,'missing');assert.equal(historyComparison({...model(),createdAt:'2026-12-05T13:00:00Z'},d,a,cfg).status,'stale');assert.equal(historyComparison(model(),{...d,market:{...d.market,source:'Coinbase BTC/USD'}},a,cfg).status,'unknown');assert.equal(historyComparison(model(),d,a,{...cfg,positioning:{...cfg.positioning,minOiGrowth4hPct:2}}).status,'incompatible');assert.equal(historyComparison(model(),d,{positioning:{BTC:{metrics:{...a.positioning.BTC.metrics,oiChange4h:-3}}}},cfg).status,'no-match');});
