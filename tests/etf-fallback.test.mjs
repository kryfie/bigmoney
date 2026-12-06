import test from 'node:test';
import assert from 'node:assert/strict';
import {parseCryptoETF,decodeCryptoETF,etfAgent} from '../agents/context.mjs';
const day=(date,totalUsdM,second=0)=>({date,totalUsdM,funds:[{ticker:'IBIT',netFlowUsdM:totalUsdM},{ticker:'FBTC',netFlowUsdM:second}]});
const fixture={symbol:'BTC',days:[day('2026-12-03',-715.6),day('2026-12-04',-535.7,null),day('2026-12-05',0)]};
const envelope=data=>({jsonrpc:'2.0',id:3,result:{content:[{type:'text',text:JSON.stringify(data)}]}});
const sse=data=>'event: message\ndata: '+JSON.stringify(envelope(data))+'\n\n';
test('ETF fallback uses published USD million totals and excludes weekends; null fund is provisional',()=>{
  assert.deepEqual(parseCryptoETF(fixture),[{date:'2026-12-03',flowUsd:-715600000,provisional:false},{date:'2026-12-04',flowUsd:-535700000,provisional:true}]);
  assert.deepEqual(decodeCryptoETF(sse(fixture)),parseCryptoETF(fixture));
  assert.deepEqual(decodeCryptoETF(JSON.stringify(envelope(fixture))),parseCryptoETF(fixture));
});
test('ETF fallback rejects mismatched totals, null totals and all-unreported funds',()=>{
  assert.throws(()=>parseCryptoETF({symbol:'BTC',days:[day('2026-12-04',-535.7,100)]}));
  assert.throws(()=>parseCryptoETF({symbol:'BTC',days:[day('2026-12-04',null,null)]}));
  assert.throws(()=>parseCryptoETF({symbol:'ETH',days:fixture.days}));
});
test('Farside HTTP403 falls back without credentials; partial latest session stays blocked',async t=>{
  const requests=[];t.mock.method(globalThis,'fetch',async(url,opts)=>{
    requests.push({url,opts});
    if(url.includes('farside'))return new Response('',{status:403});
    return new Response(sse(fixture));
  });
  const diagnostics=[];const e=await etfAgent(diagnostics,Date.parse('2026-12-06T14:00:00Z'));
  assert.equal(e.source,'CryptoETF.today');assert.equal(e.last.flowUsd,-535700000);assert.equal(e.provisional,true);assert.equal(e.stale,true);assert.equal(e.rows.length,1);assert.equal(e.last3,null);assert.equal(diagnostics[0].status,'error');assert.equal(diagnostics[1].status,'ok');assert.equal(requests[1].opts.headers.Authorization,undefined);
});
test('completed ETF session enables normal freshness and session rollups',async t=>{
  const complete={symbol:'BTC',days:[day('2026-12-02',190.2),day('2026-12-03',-715.6),day('2026-12-04',-535.7)]};
  t.mock.method(globalThis,'fetch',async url=>url.includes('farside')?new Response('',{status:403}):new Response(sse(complete)));
  const e=await etfAgent([],Date.parse('2026-12-06T14:00:00Z'));
  assert.equal(e.stale,false);assert.equal(e.last3,-1061100000);assert.equal(e.rows.length,3);assert.equal(e.provisional,false);
});
