export const DAY=86400000
const pos=x=>Number.isFinite(x)&&x>0
const avg=v=>v.reduce((a,b)=>a+b,0)/v.length
export function stats(v){
  if(!v.length)return {n:0}
  const a=v.slice().sort((x,y)=>x-y),k=Math.floor(a.length/2)
  return {n:a.length,wins:a.filter(x=>x>0).length,mean:avg(a),median:(a[k]+a[a.length-1-k])/2,min:a[0],max:a.at(-1),trim:a.length>1?avg(a.slice(0,-1)):null}
}
export function replay(d,delay=1,cost=.15){
  if(d.kind!=='big-money-intraday'||!Array.isArray(d.events)||!Array.isArray(d.timeline)||!Number.isInteger(delay)||delay<0||!Number.isFinite(cost)||cost<0)throw Error('Sprawdź plik Intraday i koszty.')
  const map=new Map(),groups=new Map(),seen=new Set(),ends=new Map()
  const episode=x=>[x.asset,x.revision,x.priceSource,x.id?.replace(/-[^-]+$/,'')].join('|')
  for(const x of d.events)if(x.from==='CONFIRMED'&&['EXPIRED','INVALIDATED'].includes(x.stage)&&!ends.has(episode(x)))ends.set(episode(x),x)
  const key=(x,t)=>[x.asset,x.priceSource,t].join('|')
  for(const x of d.timeline){
    if(!pos(x.price)||!pos(x.priceAt)||x.at<x.priceAt||x.at-x.priceAt>=60000)continue
    const k=key(x,x.priceAt)
    if(!map.has(k))map.set(k,x.price)
  }
  for(const x of d.events){
    if(x.stage!=='CONFIRMED'||seen.has(x.id)||!['LONG','SHORT'].includes(x.side)||!pos(x.price)||!pos(x.priceAt)||!x.priceSource)continue
    seen.add(x.id)
    const group=[x.priceSource,x.side,x.revision].join(' · ')
    for(const h of [5,15,30,60,0]){
      const id=group+'|'+h
      if(!groups.has(id))groups.set(id,{group,h,total:0,values:[]})
      const g=groups.get(id);g.total++
      const start=x.priceAt+delay*60000
      if(delay&&(!pos(x.at)||start<=x.at))continue
      const entry=delay?map.get(key(x,start)):x.price
      const audit=x.audit?.[h]
      let exit
      if(!h){
        const end=ends.get(episode(x))
        if(!end||end.priceAt<=start||!pos(end.at)||end.at<end.priceAt||end.at>=end.priceAt+60000)continue
        exit=delay?map.get(key(x,end.priceAt+delay*60000)):end.price
      }else exit=!delay&&audit?.status==='done'&&audit.at===start+h*60000?audit.price:map.get(key(x,start+h*60000))
      if(pos(entry)&&pos(exit))g.values.push((x.side==='LONG'?1:-1)*100*(exit/entry-1)-cost)
    }
  }
  return [...groups.values()].map(({group,h,total,values})=>({group,h,total,...stats(values)}))
}
export function risk(margin,lev,stop,cost,budget){
  if(![margin,lev,stop,budget].every(pos)||lev<1||!Number.isFinite(cost)||cost<0)return null
  const notional=margin*lev,loss=notional*(stop+cost)/100
  return {notional,loss,maxMargin:budget*100/(lev*(stop+cost)),over:loss>budget||loss>=margin}
}
// Daily source. Keep gaps visible by resetting indicators after a missing day.
export function csv(text){
  const [head,...lines]=text.trim().replaceAll('"','').split(/\r?\n/)
  const fields=head.split(','),at=k=>fields.indexOf(k)
  if(at('time')<0)throw Error('Brak kolumny time')
  return lines.map(line=>{
    const f=line.split(','),num=k=>f[at(k)]?.trim()?Number(f[at(k)]):null
    const p=at('PriceUSD')>=0?num('PriceUSD'):num('ReferenceRateUSD'),s=num('SplyCur')
    const m=num('CapMrktCurUSD')??(pos(s)&&pos(p)?s*p:null)
    const ratio=num('CapMVRVCur')
    return {t:Date.parse(f[at('time')]?.slice(0,10)),p,m,s,r:num('CapRealUSD')??(pos(m)&&pos(ratio)?m/ratio:null),fees:num('FeeTotUSD')??(num('FeeTotNtv')!=null&&pos(p)?num('FeeTotNtv')*p:null),tx:num('TxCnt')}
  })
}
export function community(data,asset){
  const fields=['time','PriceUSD','CapMrktCurUSD','CapMVRVCur','SplyCur','FeeTotNtv','TxCnt']
  if(!Array.isArray(data)||data.some(x=>x.asset!==asset.toLowerCase()))throw Error('Niepoprawny rynek')
  return csv([fields.join(','),...data.map(x=>fields.map(k=>x[k]).join(','))].join('\n'))
}
export function history(rows,now=Date.now()){
  const days=new Map()
  for(const x of rows)if(pos(x.p)&&pos(x.t)&&x.t%DAY===0&&x.t+DAY<=now)days.set(x.t,x)
  const out=[],week=[]
  let prev,n=0,mean=0,sum=0
  for(const x of [...days.values()].sort((a,b)=>a.t-b.t)){
    if(prev&&x.t!==prev+DAY){out.length=week.length=n=mean=sum=0}
    prev=x.t
    if(new Date(x.t).getUTCDay()===0)week.push(x.p)
    const w=week.length>=200?avg(week.slice(-200)):null
    if(pos(x.m)){
      const delta=x.m-mean;mean+=delta/++n;sum+=delta*(x.m-mean)
    }
    const ratio=pos(x.m)&&pos(x.r)?x.m/x.r:null
    out.push({...x,w,ratio,real:pos(x.s)&&pos(x.r)?x.r/x.s:null,nupl:ratio?100*(1-1/ratio):null,
      z:ratio&&n>=365&&sum>0?(x.m-x.r)/Math.sqrt(sum/n):null})
  }
  return out
}
export const grades=['Bardzo niska wycena','Atrakcyjnie','Neutralnie','Drogo','Ekstremalnie drogo']
export function read(a,i=a.length-1){
  if(i<199)return null
  const x=a[i],ma=k=>avg(a.slice(i-k+1,i+1).map(y=>y.p)),fast=ma(50),slow=ma(200)
  const trend=x.p>fast&&fast>slow?'Wzrostowy':x.p<fast&&fast<slow?'Spadkowy':'Mieszany'
  const multiple=x.w?x.p/x.w:null
  // Count valuation based on realized cap only once. Other metrics are diagnostics.
  const score=multiple&&x.ratio?Math.sqrt(multiple*x.ratio):null
  const grade=score?grades[[1,1.4,2.4,3.5,Infinity].findIndex(b=>score<b)]:null
  const peak=Math.max(...a.slice(Math.max(0,i-364),i+1).map(y=>y.p))
  const change=k=>{
    const v=a.slice(i-59,i+1).map(y=>y[k])
    if(!v.every(x=>Number.isFinite(x)&&x>=0)||!avg(v.slice(0,30)))return null
    return 100*(avg(v.slice(30))/avg(v.slice(0,30))-1)
  }
  return {...x,fast,slow,trend,multiple,score,grade,draw:100*(x.p/peak-1),feesChange:change('fees'),txChange:change('tx')}
}
// Fixed non-overlapping windows. Signal at close i, execution one day later.
export function check(a,h){
  const groups=new Map(),all=[]
  for(let i=h===90?199:1399;i+h+1<a.length;i+=h){
    const x=read(a,i),name=h===90?x.trend:x.grade
    if(!name)continue
    const v=(a[i+h+1].p/a[i+1].p-1)*100-.2
    if(!groups.has(name))groups.set(name,[])
    groups.get(name).push(v);all.push(v)
  }
  return [...groups,['Wszystkie okresy',all]].map(([name,v])=>({name,...stats(v)}))
}
export function holdings(entries,asset){
  const rows=entries.filter(x=>x.asset===asset)
  if(!rows.every(x=>pos(x.units)&&pos(x.cost)))throw Error('Błędna transza')
  const cost=rows.reduce((s,x)=>s+x.cost,0),units=rows.reduce((s,x)=>s+x.units,0)
  return {cost,units,average:units?cost/units:null}
}
