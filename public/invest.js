import {DAY,csv,community,history,read,check,replay,risk,holdings} from './models.js'
const el=id=>document.getElementById(id), num=id=>el(id).valueAsNumber
const fmt=(x,n=2)=>Number.isFinite(x)?x.toLocaleString('pl-PL',{maximumFractionDigits:n}):'—'
const pct=(x,n=2)=>Number.isFinite(x)?fmt(x,n)+'%':'—'
const date=t=>new Date(t).toISOString().slice(0,10)
const create=(tag,value='',cls='')=>{
  const e=document.createElement(tag);e.className=cls;e.textContent=value;return e
}
function grid(root,headers,rows){
  const wrap=create('div','','table-wrap'),table=create('table')
  for(const [i,row] of [headers,...rows].entries()){
    const tr=table.insertRow()
    for(const v of row){
      const cell=create(i?'td':'th')
      if(v instanceof Node)cell.append(v)
      else cell.textContent=v
      tr.append(cell)
    }
  }
  wrap.append(table);root.append(wrap)
}
let paper=null
function simulate(){
  const cost=num('friction'),r=risk(num('marginSim'),num('levSim'),num('stopSim'),cost,num('budgetSim'))
  const line=el('lossSim')
  line.className=!r||r.over?'negative':''
  line.textContent=r?(r.over?'Przekroczony limit lub depozyt. ':'')+'Nominał '+fmt(r.notional)+' USDT · strata przy SL z kosztami '+fmt(r.loss,4)+' USDT · depozyt odpowiadający limitowi '+fmt(r.maxMargin)+' USDT.':'Sprawdź kwoty, koszty, SL i dźwignię.'
  if(!paper)return
  const root=el('paperResult')
  root.replaceChildren()
  try{
    const rows=replay(paper,Number(el('delay').value),cost)
    root.append(create('p',date(paper.from)+' – '+date(paper.generatedAt)+' UTC · '+(rows.length?'Koniec sygnału = unieważnienie lub wygaśnięcie z takim samym opóźnieniem wyjścia. Próby mogą się nakładać. Ostatnia kolumna pokazuje wpływ pojedynczego najlepszego wyniku.':'Brak potwierdzeń.')))
    if(rows.length)grid(root,['Instrument · kierunek · reguły','Czas','Zyskowne / ocenione','Brak','Średnia','Mediana','Najgorszy','Śr. bez najlepszego'],rows.map(x=>[x.group,x.h?x.h+' min':'Koniec sygnału',x.n?x.wins+' / '+x.n:'—',x.total-x.n,...[x.mean,x.median,x.min,x.trim].map(v=>pct(v,3))]))
    if(rows.length)root.append(create('p','Tylko symulacja. '+(rows.some(x=>x.n<30)?'Co najmniej jedna grupa ma mniej niż 30 wyników. ':'')+'Brak obejmuje niepełne odczyty i nieupłynięty czas. Próg 30 to ostrzeżenie o małej próbie, bez testu istotności.','muted'))
  }catch(e){root.textContent=e.message}
}
for(const id of ['friction','delay','marginSim','levSim','stopSim','budgetSim'])el(id).oninput=simulate
simulate()
async function loadPaper(files){
  paper=null
  el('paperLoad').disabled=el('paperFile').disabled=true
  el('paperResult').textContent='Przeliczam potwierdzenia…'
  try{
    const reports=[]
    if(files?.length){
      for(const file of files)reports.push(JSON.parse(await file.text()))
    }else{
      const res=await fetch('/api/intraday/replay')
      if(!res.ok)throw Error('HTTP '+res.status)
      reports.push(await res.json())
    }
    if(reports.some(d=>d.kind!=='big-money-intraday'||!Array.isArray(d.timeline)||!Array.isArray(d.events)||!Number.isFinite(d.from)||!Number.isFinite(d.generatedAt)))throw Error('Użyj eksportu Intraday JSON.')
    reports.sort((a,b)=>b.generatedAt-a.generatedAt)
    paper={kind:reports[0].kind,from:Math.min(...reports.map(x=>x.from)),generatedAt:reports[0].generatedAt,events:reports.flatMap(x=>x.events),timeline:reports.flatMap(x=>x.timeline)}
    simulate()
  }catch(e){el('paperResult').textContent='Nie można odczytać raportu. '+e.message}
  finally{el('paperLoad').disabled=el('paperFile').disabled=false}
}
el('paperLoad').onclick=()=>loadPaper()
el('paperFile').onchange=e=>{if(e.target.files.length)loadPaper([...e.target.files])}

const assets=['BTC','ETH'],series={},result={}
let mode='mid',loading=false
async function get(asset,page){
  const res=await fetch('/api/series?asset='+asset+'&page='+page)
  if(!res.ok)throw Error('HTTP '+res.status)
  return page==='chain'?res.text():res.json()
}
async function fetchSeries(asset){
  let chain=[]
  try{chain=history(community((await get(asset,'api')).data,asset))}catch{}
  if(chain.length>=1400&&Date.now()-chain.at(-1).t<3*DAY&&chain.at(-1).ratio)
    return {a:chain,source:'Coin Metrics API',unit:'USD'}
  try{
    const archive=history(csv(await get(asset,'chain')))
    if(archive.length>=200&&(!chain.length||archive.at(-1).t>chain.at(-1).t))chain=archive
  }catch{}
  if(chain.length>=1400&&Date.now()-chain.at(-1).t<3*DAY&&chain.at(-1).ratio)
    return {a:chain,source:'Coin Metrics',unit:'USD'}
  const pages=await Promise.allSettled([0,1,2,3].map(p=>get(asset,p)))
  const bn=history(pages.flatMap(p=>p.status==='fulfilled'&&Array.isArray(p.value)?p.value.map(x=>({t:+x[0],p:+x[4]})):[]))
  if(chain.length>=200&&Date.now()-chain.at(-1).t<3*DAY&&(!bn.length||chain.length>=1400))return {a:chain,source:'Coin Metrics',unit:'USD'}
  if(bn.length>=200)return {a:bn,source:'Binance · bez on-chain',unit:'USDT'}
  if(chain.length>=200)return {a:chain,source:'Coin Metrics',unit:'USD'}
  throw Error('Brak ciągłej serii 200 dni. Spróbuj ponownie lub wczytaj CSV.')
}
function chart(root,a){
  const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg')
  const prices=a.slice(-365).map(x=>x.p),min=Math.min(...prices),spread=Math.max(...prices)-min||1
  svg.setAttribute('viewBox','0 0 500 90');svg.setAttribute('preserveAspectRatio','none')
  const path=document.createElementNS(ns,'polyline')
  path.setAttribute('points',prices.map((x,i)=>[i*500/(prices.length-1),85-80*(x-min)/spread].join(',')).join(' '))
  path.setAttribute('stroke','var(--gold)');path.setAttribute('stroke-width','2');path.setAttribute('fill','none')
  svg.append(path);root.append(svg,create('div',prices.length+' dni · min '+fmt(min)+' / maks '+fmt(Math.max(...prices)),'muted tiny'))
}
function renderInvest(){
  const mid=mode==='mid',pair=el('invPair')
  pair.replaceChildren()
  for(const id of ['mid','long'])el(id).className=id===mode?'primary':'secondary'
  el('invNote').textContent=loading?'Pobieram zamknięte dni UTC…':mid?'Trend z dziennych średnich 50 i 200. Test po 90 dniach.':'Wycena historyczna względem kosztu sieci i średniej 200 tygodni. Eksperymentalna skala, bez prognozy ceny.'
  const snap=typeof latestData==='object'?latestData?.snapshot:null
  const fresh=snap&&Date.now()-Date.parse(snap.observedAt)<5400000
  for(const asset of assets){
    const box=create('article','','card'),s=series[asset]
    pair.append(box);box.append(create('div',asset+' / '+(s?.unit||'—'),'eyebrow'))
    delete result[asset]
    if(!s?.a){box.append(create('p',s?.error||'Oczekiwanie na serię…','muted'));continue}
    const x=read(s.a),stale=Date.now()-x.t>=3*DAY
    const test=check(s.a,mid?90:365),years=mid?null:check(s.a,1095)
    const similar=test.find(g=>g.name===(mid?x.trend:x.grade))?.n||0
    result[asset]={source:s.source,unit:s.unit,stale,metrics:x,test,years}
    box.append(create('h3',stale?'Nieaktualne · ocena wstrzymana':mid?x.trend:x.grade||'Brak pełnej wyceny'),create('div',fmt(x.p)+' '+s.unit+' · '+date(x.t)+' UTC · '+s.source,'muted'))
    if(!stale&&(mid||x.grade))box.append(create('p','Podobne okresy w teście: '+similar+(similar<10?' · bardzo mała próba, brak podstaw do decyzji na tej podstawie.':''),'muted'))
    chart(box,s.a)
    function row(name,v){
      const r=create('div','','row-between');r.append(create('span',name,'muted'),create('strong',v));box.append(r)
    }
    if(mid){
      row('SMA 50 / 200 dni',fmt(x.fast)+' / '+fmt(x.slow))
      row('Dołek / szczyt 30 dni',fmt(Math.min(...s.a.slice(-30).map(y=>y.p)))+' / '+fmt(Math.max(...s.a.slice(-30).map(y=>y.p))))
      row('Zmiana 90 dni',pct(100*(x.p/s.a.at(-91).p-1)))
    }else{
      row('SMA 200 tygodni',fmt(x.w))
      row('Cena / SMA 200 tyg.',fmt(x.multiple))
      row('Realized Price',fmt(x.real))
      row('MVRV / Z-Score',fmt(x.ratio)+' / '+fmt(x.z))
      row('NUPL',pct(x.nupl))
      row('Wskaźnik wyceny',fmt(x.score))
      if(!x.grade)box.append(create('p','Potrzebne są 200 pełnych zamknięć tygodniowych oraz MVRV. Wczytaj pełny CSV, jeśli brakuje kapitalizacji zrealizowanej.','muted'))
    }
    row('Od szczytu do 365 dni',pct(x.draw))
    if(asset==='ETH'){
      row('Opłaty sieci USD · 30 vs 30 dni',pct(x.feesChange))
      row('Liczba transakcji · 30 vs 30 dni',pct(x.txChange))
    }
    const m=fresh?snap.analysis?.positioning?.[asset]?.metrics:null
    row('OI 4 h / funding 8 h',pct(m?.oiChange4h)+' / '+pct(m?.funding8h,4))
    const etf=snap?.data?.etf
    if(asset==='BTC')row('ETF BTC · mln USD',fresh&&etf?.last&&!etf.stale&&!etf.provisional&&!etf.last.provisional&&Number.isFinite(etf.last.flowUsd)?fmt(etf.last.flowUsd/1e6)+' · '+etf.last.date:'—')
    box.append(create('p','Test · '+(mid?'90':'365')+' dni po odczycie','eyebrow'))
    grid(box,['Stan','Dodatnie','Średnia','Mediana','Min.'],test.map(g=>[g.name,g.n?g.wins+'/'+g.n:'—',pct(g.mean),pct(g.median),pct(g.min)]))
    if(years){
      const more=create('details','','fold')
      more.append(create('summary','Dodatkowy test · 3 lata'))
      grid(more,['Stan','Dodatnie','Mediana','Min.'],years.map(g=>[g.name,g.n?g.wins+'/'+g.n:'—',pct(g.median),pct(g.min)]))
      box.append(more)
    }
    if(!test.at(-1).n)box.append(create('p','Brak kompletnych okien testowych.','muted'))
  }
}
async function loadSeries(){
  if(loading)return
  loading=true;el('invLoad').disabled=true
  for(const asset of assets){delete series[asset];el('csv'+asset).disabled=true}
  renderInvest()
  await Promise.all(assets.map(async asset=>{
    try{series[asset]=await fetchSeries(asset)}catch(e){series[asset]={error:e.message}}
    el('csv'+asset).disabled=false
  }))
  loading=false;el('invLoad').disabled=false;renderInvest()
}
document.querySelector('[data-tab="invest"]').addEventListener('click',()=>Object.keys(series).length?renderInvest():loadSeries())
el('invLoad').onclick=loadSeries
for(const id of ['mid','long'])el(id).onclick=()=>{mode=id;renderInvest()}
for(const asset of assets)el('csv'+asset).onchange=async e=>{
  if(!e.target.files.length)return
  try{
    const a=history(csv(await e.target.files[0].text()))
    if(a.length<200)throw Error('Wymagane co najmniej 200 ciągłych zamknięć.')
    series[asset]={a,source:'Własny CSV · '+asset,unit:'USD'}
  }catch(err){series[asset]={error:err.message}}
  renderInvest()
}
setInterval(()=>{if(!el('invest').classList.contains('hidden'))renderInvest()},60000)

const key='bm.spot.v1',fields=['cash','reserve','parts','weight']
let entries=[]
try{
  const data=JSON.parse(localStorage.getItem(key)||'{}')
  if(Array.isArray(data.entries))entries=data.entries
  for(const id of fields)if(data[id]!=null)el(id).value=data[id]
}catch{el('storeErr').textContent='Nie udało się odczytać portfela.'}
const state=()=>({entries,...Object.fromEntries(fields.map(id=>[id,el(id).value]))})
function save(){
  try{localStorage.setItem(key,JSON.stringify(state()))}catch{el('storeErr').textContent='Brak zapisu lokalnego. Pobierz JSON przed zamknięciem.'}
  portfolio()
}
function portfolio(){
  const root=el('bookInv'),[cash,reserve,parts,weight]=fields.map(num)
  root.replaceChildren()
  const size=(cash-reserve)/parts
  el('plan').textContent=cash>=reserve&&reserve>=0&&parts>=1&&Number.isInteger(parts)&&weight>=0&&weight<=100?
    'Jedna transza '+fmt(size)+' USDC · BTC '+fmt(size*weight/100)+' · ETH '+fmt(size*(1-weight/100))+'. Aktualizuj saldo ręcznie po każdym zakupie.':'Wpisz dostępne saldo, rezerwę do wysokości salda, liczbę transz i udział BTC.'
  grid(root,['Aktywo','Ilość','Koszt USDC','Średnia USDC'],assets.map(asset=>{
    const x=holdings(entries,asset);return [asset,fmt(x.units,8),fmt(x.cost),fmt(x.average)]
  }))
  if(entries.length)grid(root,['Data','Moneta','USDC','Ilość',''],entries.map((x,i)=>{
    const b=create('button','Usuń','ghost')
    b.onclick=()=>{if(confirm('Usunąć ten wpis?')){entries.splice(i,1);save()}}
    return [x.date,x.asset,fmt(x.cost),fmt(x.units,8),b]
  }))
}
for(const id of fields)el(id).oninput=save
el('bdate').value=el('bdate').max=new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Warsaw'})
el('buyForm').onsubmit=e=>{
  e.preventDefault()
  entries.push({asset:el('coin').value,date:el('bdate').value,cost:num('bcost'),units:num('bunits')})
  el('bcost').value=el('bunits').value='';save()
}
portfolio()
el('invSave').onclick=()=>{
  const link=create('a')
  link.download='big-money-spot-'+date(Date.now())+'.json'
  link.href=URL.createObjectURL(new Blob([JSON.stringify({version:1,generatedAt:new Date(),mode,result,portfolio:state()},null,2)],{type:'application/json'}))
  link.click();setTimeout(()=>URL.revokeObjectURL(link.href),3000)
}
