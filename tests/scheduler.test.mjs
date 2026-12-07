import test from 'node:test';
import assert from 'node:assert/strict';
import {checkSchedules,lastHistoryDue} from '../worker/scheduler.mjs';
const now=Date.parse('2026-12-07T10:36:00Z');
const iso=(n)=>new Date(n).toISOString();
function fixture({age=0,historyAge=0,runs=[],postStatus=204,getStatus=200,token='test-token'}={}){
  const calls=[];
  const env={GITHUB_ACTIONS_TOKEN:token,DB:{prepare(sql){return {async first(){return sql.includes('snapshots')?{observed_at:iso(now-age*60000)}:{created_at:iso(now-historyAge*60000)};}};}}};
  const request=async(url,init)=>{calls.push({url,init});assert.equal(init.headers.Authorization,'Bearer test-token');assert.equal(init.redirect,'manual');return init.method==='POST'?new Response(null,{status:postStatus,headers:{Location:'https://example.invalid/'}}):Response.json({workflow_runs:runs},{status:getStatus,headers:{Location:'https://example.invalid/'}});};
  return {env,request,calls};
}
test('history cutoff Monday 04:17 UTC including early Monday',()=>{
  assert.equal(iso(lastHistoryDue(now)),'2026-12-07T04:17:00.000Z');
  assert.equal(iso(lastHistoryDue(Date.parse('2026-12-07T04:16:59Z'))),'2026-11-30T04:17:00.000Z');
});
test('no token disables backup without network or database',async()=>{
  assert.deepEqual(await checkSchedules({},{now,request:()=>{throw Error('unexpected');}}),{status:'not-configured'});
});
test('fresh data do not trigger either workflow',async()=>{
  const x=fixture();assert.deepEqual(await checkSchedules(x.env,{now,request:x.request}),{agents:'fresh',history:'fresh'});assert.equal(x.calls.length,0);
});
test('stale data and missed weekly schedule trigger existing workflows only',async()=>{
  const x=fixture({age:40,historyAge:1440});assert.deepEqual(await checkSchedules(x.env,{now,request:x.request}),{agents:'dispatched',history:'dispatched'});
  const posts=x.calls.filter(c=>c.init.method==='POST');assert.equal(posts.length,2);
  for(const p of posts){assert.match(p.url,/^https:\/\/api\.github\.com\/repos\/kryfie\/bigmoney\/actions\/workflows\/(agents|history)\.yml\/dispatches$/);assert.deepEqual(JSON.parse(p.init.body),{ref:'main'});}
});
test('queued run is not duplicated',async()=>{
  const x=fixture({age:60,runs:[{status:'queued',created_at:iso(now-1000)}]});assert.equal((await checkSchedules(x.env,{now,request:x.request})).agents,'already-running');assert.equal(x.calls.length,1);
});
test('recent completed attempt leaves time for ingestion and retry',async()=>{
  const x=fixture({age:60,runs:[{status:'completed',created_at:iso(now-120000)}]});assert.equal((await checkSchedules(x.env,{now,request:x.request})).agents,'recent-attempt');assert.equal(x.calls.length,1);
});
test('dispatch failure is visible without logging credential',async()=>{
  const x=fixture({age:40,postStatus:403});await assert.rejects(checkSchedules(x.env,{now,request:x.request}),/agents.yml: GitHub dispatch HTTP 403/);
});

test('redirect from workflow list is rejected and does not dispatch',async()=>{
  const x=fixture({age:40,getStatus:302});
  await assert.rejects(checkSchedules(x.env,{now,request:x.request}),/agents.yml: GitHub list HTTP 302/);
  assert.equal(x.calls.length,1);
});
test('redirect from workflow dispatch is rejected',async()=>{
  const x=fixture({age:40,postStatus:307});
  await assert.rejects(checkSchedules(x.env,{now,request:x.request}),/agents.yml: GitHub dispatch HTTP 307/);
  assert.equal(x.calls.length,2);
});
