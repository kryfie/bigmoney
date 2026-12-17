import test from 'node:test'
import assert from 'node:assert/strict'
import {DAY,history,csv,community,read,check,replay,holdings,risk} from '../public/models.js'
import {series} from '../worker/series.mjs'
const rows=Array.from({length:3000},(_,i)=>({t:(11000+i)*DAY,p:i+1,s:10,m:10*(i+1),r:5*(i+1)}))
test('weekly closes, cap reconstruction and ratios',()=>{
 const x=read(history(rows))
 assert.equal(x.nupl,50);assert.equal(x.real,1500);assert.equal(x.trend,'Wzrostowy')
 assert.equal(x.w,rows.filter(x=>!new Date(x.t).getUTCDay()).slice(-200).reduce((s,x)=>s+x.p,0)/200)
 const raw={asset:'eth',time:'2026-01-01',PriceUSD:'3',CapMrktCurUSD:'100',CapMVRVCur:'2',FeeTotNtv:'4'}
 assert.equal(community([raw],'ETH')[0].r,50)
 assert.equal(community([raw],'ETH')[0].fees,12)
 assert.throws(()=>community([raw],'BTC'))
})
test('no look-ahead, no unfinished days or bridging gaps',()=>{
 assert.deepEqual(read(history(rows),1500),read(history(rows.slice(0,1501))))
 assert.equal(history(rows,rows[999].t+1).length,999)
 assert.equal(history([...rows.slice(0,500),...rows.slice(600)]).length,2400)
 assert.equal(check(history(rows),1095).at(-1).n,1)
 assert.equal(check(history(rows),90).at(-1).n,31)
})
test('missing data cannot give valuation',()=>{
 assert.equal(read(history(rows.map(({t,p})=>({t,p})))).grade,null)
 assert.equal(csv('time,PriceUSD,ReferenceRateUSD\n2026-01-01,,4')[0].p,null)
})
test('costs, stop budget and weighted purchases',()=>{
 assert.equal(risk(20,2,1,.15,1).over,false)
 assert.equal(risk(100,5,1,.15,1).over,true)
 assert.equal(risk(20,0,1,.15,1),null)
 assert.equal(holdings([{asset:'BTC',cost:50,units:2},{asset:'BTC',cost:100,units:1}],'BTC').average,50)
})
test('delayed fills, deduplication, termination and missing quotes',()=>{
 const m=60000,x={id:'BTC-1-CONFIRMED',stage:'CONFIRMED',side:'SHORT',priceAt:m,at:m+5,price:105,priceSource:'OKX',asset:'BTC',revision:'a'}
 const end={...x,id:'BTC-1-EXPIRED',from:'CONFIRMED',stage:'EXPIRED',priceAt:6*m,at:6*m+5}
 const d={kind:'big-money-intraday',events:[x,x,end],timeline:[{...x,priceAt:2*m,at:2*m+2,price:100},{...x,priceAt:7*m,at:7*m+1,price:99}]}
 const v=replay(d)
 assert.equal(v[0].n,1);assert.equal(v[1].n,0);assert.ok(Math.abs(v.at(-1).mean-.85)<1e-8)
 d.timeline[1].priceSource='Other'
 assert.equal(replay(d)[0].n,0)
})
test('upstream allowlist',async()=>{
 assert.equal((await series(new URL('https://x/?asset=BTC&page=4'))).status,400)
 assert.equal((await series(new URL('https://x/?asset=X&page=chain'))).status,400)
})
