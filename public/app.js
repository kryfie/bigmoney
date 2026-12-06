'use strict';
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const fmt=(x,d=0)=>typeof x==='number'&&Number.isFinite(x)?new Intl.NumberFormat('pl-PL',{maximumFractionDigits:d,minimumFractionDigits:0}).format(x):'—';
const money=(x,d=0)=>typeof x==='number'&&Number.isFinite(x)?fmt(x,d)+' USD':'—';
const pc=(x,d=2)=>typeof x==='number'&&Number.isFinite(x)?(x>0?'+':'')+fmt(x,d)+'%':'—';
const quote=(x,c='USD')=>typeof x==='number'&&Number.isFinite(x)?fmt(x,2)+' '+c:'—';
const mini=x=>typeof x==='number'&&Number.isFinite(x)?(Math.abs(x)>=1e9?fmt(x/1e9,2)+' mld':Math.abs(x)>=1e6?fmt(x/1e6,2)+' mln':fmt(x,0)):'—';
const date=x=>x?new Date(x).toLocaleString('pl-PL',{timeZone:'Europe/Warsaw',dateStyle:'short',timeStyle:'short'}):'—';
const finite=x=>typeof x==='number'&&Number.isFinite(x);
const cls=x=>finite(x)?x>0?'positive':x<0?'negative':'neutral':'unknown';
const actionClass=x=>x==='BUY'?'positive':x==='SELL'?'negative':x==='HOLD'?'unknown':'neutral';
const el=(tag,classes='',text='')=>{const e=document.createElement(tag);if(classes)e.className=classes;if(text!==''&&text!==null)e.textContent=String(text);return e;};
const set=(id,text,c)=>{const a=$(id);a.textContent=text;if(c)a.className=c;};
const clear=id=>{const a=$(id);a.replaceChildren();return a;};
const empty=(parent,t='Brak danych. Agenci jeszcze nie zapisali odczytu.')=>parent.append(el('div','empty',t));
const row=(label,value)=>{const r=el('div','row-between item');r.append(el('span','muted',label),el('strong','',value));return r;};
const metric=(label,value,detail='',c='')=>{const e=el('div','metric');e.append(el('div','label',label),el('div','value '+c,value),el('div','tiny muted',detail));return e;};
const safeLink=(label,url)=>{const a=el('a','source',label);try{const u=new URL(url);if(u.protocol==='https:'){a.href=u.href;a.target='_blank';a.rel='noopener noreferrer';}}catch{}return a;};
let latestData=null;
function chart(history){
  const svg=$('#chart');svg.replaceChildren();
  const valid=history.filter(h=>finite(h.price)),ns='http://www.w3.org/2000/svg';
  function draw(tag,attrs,text){const e=document.createElementNS(ns,tag);Object.entries(attrs).forEach(([k,v])=>e.setAttribute(k,v));if(text)e.textContent=text;svg.append(e);return e;}
  if(valid.length<2){draw('text',{x:380,y:112,'text-anchor':'middle',fill:'#9aa8bc','font-size':15},'Wykres pojawi się po min. 2 odczytach');$('#chartRange').textContent='—';return;}
  const values=valid.map(v=>v.price),max=Math.max(...values),min=Math.min(...values),range=Math.max(max-min,Math.max(1,max*.003)),left=64,right=745,top=14,bottom=188,start=Date.parse(valid[0].at),end=Date.parse(valid.at(-1).at);
  const x=v=>left+(Date.parse(v.at)-start)/Math.max(1,end-start)*(right-left),y=v=>bottom-(v-min)/range*(bottom-top);
  for(let i=0;i<5;i++){const val=min+i*range/4,yy=bottom-i*(bottom-top)/4;draw('line',{x1:left,x2:right,y1:yy,y2:yy,stroke:'#293140','stroke-dasharray':'4 5'});draw('text',{x:left-8,y:yy+4,'text-anchor':'end',fill:'#8b98aa','font-size':10},fmt(val));}
  let path='',prior=null;
  for(const p of valid){const command=prior&&p.source===prior.source&&Date.parse(p.at)-Date.parse(prior.at)<=90*60000?'L':'M';path+=command+x(p).toFixed(2)+' '+y(p.price).toFixed(2)+' ';prior=p;}
  draw('path',{d:path,fill:'none',stroke:'#eab308','stroke-width':2.5,'stroke-linecap':'round','stroke-linejoin':'round'});
  draw('circle',{cx:x(valid.at(-1)),cy:y(valid.at(-1).price),r:4,fill:'#eab308'});
  $('#chartRange').textContent=date(valid[0].at)+' – '+date(valid.at(-1).at);
}
function reportCard(r){
  const d=el('details','card report'),s=el('summary'),title=el('div'),modern=r.decision?.kind==='market-signal';
  title.append(el('strong','',r.label),el('div','tiny muted',date(r.observedAt)+' · '+quote(r.price,r.currency||'USD')));
  s.append(title,el('b',modern?actionClass(r.decision.action):'unknown',modern?r.decision.action:'Archiwum'));d.append(s);
  const b=el('div','report-body');
  if(!modern)b.append(el('p','muted','Raport ze starszej wersji. Historyczne dane w pełnym JSON; nie są traktowane jako nowy sygnał.'));
  if(r.comparedToMorning)b.append(row('Od raportu porannego',pc(r.comparedToMorning.priceChange)+(r.comparedToMorning.decisionBefore?' · '+r.comparedToMorning.decisionBefore+' → '+r.comparedToMorning.decisionNow:'')));
  if(r.historyComparison?.sample)b.append(row('Archiwalne porównanie · epizody',r.historyComparison.sample.episodes),el('p','tiny muted',r.historyComparison.reason));
  if(r.positioning?.BTC){b.append(row('Pozycjonowanie BTC',r.positioning.BTC.headline),el('p','muted',r.positioning.BTC.scenario));}
  if(r.eth)b.append(row('ETH spot',quote(r.eth.price,r.eth.currency)+' · '+pc(r.eth.change24h)),row('SMT',smtLabels[r.smt?.status]?.[0]||'Brak danych'),el('p','muted',r.smt?.reason||''));
  if(r.newsRisk)b.append(row('Ryzyko BTC',riskLabels[r.newsRisk.status]?.[0]||'Brak weryfikacji'),el('p','muted',r.newsRisk.reason));
  if(modern){for(const q of r.questions||[]){b.append(el('b','',q.title),el('p','',q.body));}}
  if(r.summary){
    b.append(el('h3','','Podsumowanie tygodnia'),row('Zmiana kursu BTC',pc(r.summary.priceChange)),row('Odczyty',r.summary.observations),row('ETF',money(r.summary.etfNet)),row('Alerty',r.summary.alertsCount));
    const a=r.summary.signalAudit;
    if(a){b.append(el('h3','','Ocena obserwacji 4 / 24 / 72h'),el('p','muted tiny','Liczba odczytów sygnału: '+Object.entries(a.decisionCounts).map(([k,v])=>k+' '+v).join(' · ')));
      const t=el('div','table-wrap');const kind={'market-signal':'BUY/SELL','momentum-4h':'Momentum','spot-imbalance':'Spot','smt':'SMT','positioning-risk':'Zatłoczenie','positioning-confirmed':'Potwierdzona rozbieżność','trend-benchmark':'Benchmark trendu'};
      table(t,['Typ / aktywo','Kierunek','Okres','Traf.','Nietraf.','Bez zmiany','Oczek.','Brak'],a.groups.map(g=>[(kind[g.kind]||g.kind)+' '+g.asset+' · v'+(g.ruleVersion??1),g.direction==='up'?'↑':'↓',g.hours+'h',g.hit,g.miss,g.flat,g.pending,g.missing]));b.append(t,el('p','tiny muted',a.notes));
    }
  }
  d.append(b);return d;
}
function table(parent,heads,rows){const t=el('table'),h=el('thead'),hr=el('tr');heads.forEach(x=>hr.append(el('th','',x)));h.append(hr);t.append(h);const b=el('tbody');for(const r of rows){const tr=el('tr');for(const x of r){const td=el('td');if(x instanceof Node)td.append(x);else td.textContent=x??'—';tr.append(td);}b.append(tr);}t.append(b);parent.append(t);}
const riskLabels={review:['Sprawdź komunikat','neutral'],watch:['Obserwuj zagrożenia','neutral'],'no-signal':['Brak wykrytego komunikatu','unknown'],unknown:['Brak weryfikacji','negative']};
const pubDate=i=>i.datePrecision==='day'?i.date.slice(0,10):date(i.date);
const newsLabels={official:['Komunikat u źródła','positive'],analysis:['Analiza techniczna','neutral'],unverified:['Niepotwierdzona relacja','unknown']};
function renderNews(parent,news,stale){
  if(news?.filterVersion!==1){empty(parent,'Brak zweryfikowanego odczytu. Uruchom agentów.');return;}
  const risk=news.risk || {status:'unknown',reason:'Brak oceny.'};
  const [label,color]=stale?['Odczyt nieaktualny','negative']:(riskLabels[risk.status]||riskLabels.unknown);
  const title=el('div','row-between news-top');title.append(el('h3','','Ryzyko fundamentalne BTC'),el('strong',color,label));parent.append(title,el('p','muted',risk.reason));
  if(['review','unknown'].includes(risk.status))parent.append(el('p','neutral tiny','Weryfikacja u źródła konieczna. Sama wiadomość nie stanowi sygnału SELL.'));
  for(const item of risk.evidence||[]){const e=el('div','item');e.append(safeLink(item.title,item.url),el('p','',item.source+' · '+pubDate(item)));parent.append(e);}
  parent.append(el('p','tiny muted','Źródła dostępne: '+news.available+'/'+news.total+' · Brak sygnału nie oznacza braku zagrożeń.'));
  const items=news.items||[],already=new Set((risk.evidence||[]).map(x=>x.url));
  const publication=item=>{
    const d=el('div','item'),status=newsLabels[item.status]||newsLabels.unverified;
    const h=el('div','news-meta');h.append(el('span',status[1],status[0]),el('span','muted',item.source+' · '+pubDate(item)));d.append(h,safeLink(item.title,item.url));
    if(item.possibleSpeculation)d.append(el('p','neutral','Nagłówek zawiera język spekulacyjny; wymaga oceny.'));
    for(const ev of item.evidence||[]){const p=el('p');p.append(document.createTextNode('Odsyłacz do komunikatu (nie dowód tezy): '),safeLink(ev.title,ev.url));d.append(p);}
    return d;
  };
  const main=items.filter(i=>i.status!=='unverified'&&!already.has(i.url));
  if(main.length){parent.append(el('h3','news-title','Publikacje i analizy'));for(const i of main.slice(0,3))parent.append(publication(i));}
  const rest=main.slice(3),media=items.filter(i=>i.status==='unverified');
  if(rest.length){const d=el('details','fold');d.append(el('summary','','Pozostałe publikacje ('+rest.length+')'));for(const i of rest)d.append(publication(i));parent.append(d);}
  const d=el('details','fold');d.append(el('summary','','Niepotwierdzone relacje ('+media.length+') — poza decyzjami'));if(!media.length)d.append(el('p','muted tiny','Brak zachowanych relacji z monitorowanego medium.'));for(const i of media)d.append(publication(i));parent.append(d);
  parent.append(el('p','tiny muted','Filtr ocenia pochodzenie, świeżość i temat, nie udowadnia prawdziwości tez. Nie podaje procentów prawdopodobieństwa bez kalibracji.'));
}
const smtLabels={bullish:['Możliwa dywergencja wzrostowa','positive'],bearish:['Możliwa dywergencja spadkowa','negative'],none:['Brak dywergencji','unknown'],mixed:['Sygnał niejednoznaczny','neutral'],'weak-correlation':['Za słaba korelacja','neutral'],unknown:['Brak porównania','unknown']};
function renderPair(parent,eth,smt,stale){
  if(!eth&&!smt){empty(parent,'Brak odczytu ETH i SMT. Uruchom agentów.');return;}
  const grid=el('div','pair-grid'),left=el('div','pair-eth'),right=el('div','pair-smt'),ethStale=!eth||!Number.isFinite(Date.parse(eth.priceAt))||Date.now()-Date.parse(eth.priceAt)>90*60000||stale;
  left.append(el('div','small','ETHEREUM · SPOT'),el('div','pair-price',eth?quote(eth.price,eth.currency):'—'),el('div',cls(eth?.change24h),pc(eth?.change24h)+' / 24h'),el('p','muted tiny',eth?eth.source+' · '+date(eth.priceAt)+(ethStale?' · nieaktualny':''):'Brak kursu ETH'));
  if(finite(eth?.flow4h?.buyShare))left.append(row('Kupujący spot 4h',fmt(eth.flow4h.buyShare*100,1)+'%'));
  const [label,color]=stale?['Odczyt nieaktualny','negative']:(smtLabels[smt?.status]||smtLabels.unknown);
  right.append(el('div','small','SMT · BTC ↔ ETH'),el('h3',color,label),el('p','muted',smt?.reason||'Nie można porównać aktywów.'));
  if(finite(smt?.relative24h))right.append(row('ETH względem BTC · 24h',pc(smt.relative24h)),el('p','tiny muted',smt.relative24h>0?'ETH silniejsze relatywnie; oba aktywa mogą spadać.':smt.relative24h<0?'ETH słabsze relatywnie.':'Relatywnie bez zmian.'));
  if(finite(smt?.correlation))right.append(row('Korelacja zwrotów 1h · 24h',fmt(smt.correlation,2)));
  if(smt?.asOf)right.append(el('p','tiny muted',(smt.source||'Brak wspólnego źródła')+' · zamknięte świece do '+date(smt.asOf)));
  if(smt?.btc&&smt.eth){
    const detail=el('details','fold');detail.append(el('summary','','Jak wyliczono SMT?'),el('p','muted tiny','Ostatnie 4 pełne godziny vs poprzednie 24h. Próg wybicia '+fmt(smt.marginPercent,2)+'%; próg korelacji '+fmt(smt.minCorrelation,2)+'.'));
    for(const [name,x] of [['BTC',smt.btc],['ETH',smt.eth]])detail.append(row(name+' wcześniejszy zakres',quote(x.low,smt.currency)+' – '+quote(x.high,smt.currency)),row(name+' ostatnie 4h',quote(x.recentLow,smt.currency)+' – '+quote(x.recentHigh,smt.currency)));
    right.append(detail);
  }
  grid.append(left,right);parent.append(grid,el('p','tiny muted','Wyłącznie obserwacja rynku. SMT jest osobno testowane i może zakwestionować przeciwny scenariusz; korelacja nie jest prawdopodobieństwem.'));
}
const positioningLabels={'long-crowded':['Longi zatłoczone','neutral'],'short-crowded':['Shorty zatłoczone','neutral'],mixed:['Nierównowaga niepotwierdzona','neutral'],neutral:['Bez wykrytego zatłoczenia','unknown'],unknown:['Brak pełnych danych','unknown']};
function renderPositioning(parent,positions,stale,map,benchmark){
  for(const asset of ['BTC','ETH']){
    const x=positions?.[asset],m=x?.metrics||{},card=el('article','card position-card');
    const [label,color]=stale?['Nieaktualne','negative']:(positioningLabels[x?.status]||positioningLabels.unknown);
    const top=el('div','row-between');top.append(el('span','small',asset+' · POZYCJONOWANIE'),el('strong',color,label));card.append(top);
    if(!x||stale){card.append(el('h3','','Brak aktualnego scenariusza'),el('p','muted','Uruchom aktualnych agentów. Nie zakładamy zamiarów dużych uczestników.'));parent.append(card);continue;}
    card.append(el('h3','position-head',x.headline),el('p','tiny muted','Źródło: '+x.source+(m.flowSource?' · '+m.flowSource:'')));
    if(x.direction)card.append(el('div',x.direction==='up'?'positive':'negative',(x.direction==='up'?'↑ Scenariusz short squeeze':'↓ Scenariusz long squeeze')+' · '+(x.confirmed?'Rozbieżność spot/futures':'Obserwacja przed potwierdzeniem')));
    if(finite(m.longShare)){const bar=el('div','position-bar');const long=el('span','position-long');long.style.width=(m.longShare*100)+'%';bar.append(long);card.append(bar,row('Konta long / short',fmt(m.longShare*100,1)+'% / '+fmt((1-m.longShare)*100,1)+'%'));}
    else card.append(row('Konta long / short','—'));
    card.append(row('Większe pozycje · udział long',finite(m.topLongShare)?fmt(m.topLongShare*100,1)+'%':'—'),row('Funding (w przeliczeniu na 8h)',pc(m.funding8h,4)),row('OI · 4h / 24h',pc(m.oiChange4h)+' / '+pc(m.oiChange24h)),row('Kupujący spot / futures · 4h',(finite(m.spotBuyShare)?fmt(m.spotBuyShare*100,1)+'%':'—')+' / '+(finite(m.futuresBuyShare)?fmt(m.futuresBuyShare*100,1)+'%':'—')));
    const comparison=x.comparison;
    if(comparison){
      const cross=el('details','fold venue-compare'),b=comparison.secondary||comparison.bybit||{},venue=comparison.secondaryVenue||(comparison.bybitSource?'Bybit':'Gate / Bitget');
      cross.append(el('summary',comparison.status==='aligned'?'positive':comparison.status==='mixed'||comparison.status==='divergent'?'neutral':'muted',comparison.label));
      cross.append(el('p','tiny muted',comparison.detail),row(venue+' · konta long / short',finite(b.longShare)?fmt(b.longShare*100,1)+'% / '+fmt((1-b.longShare)*100,1)+'%':'—'),row(venue+' · funding / 8h',pc(b.funding8h,4)),row(venue+' · OI 4h / 24h',pc(b.oiChange4h)+' / '+pc(b.oiChange24h)));
      if(finite(b.topLongShare))cross.append(row(venue+' · większe pozycje · udział long',fmt(b.topLongShare*100,1)+'%'));
      if(b.collectedAt)cross.append(el('p','tiny muted',venue+': konta '+date(b.accountsAt)+' · OI '+date(b.oiAt)+' · funding '+date(b.fundingAt)+(b.fundingKind==='indicative-received'?' (czas pobrania wskazywanej stawki)':'')));
      const label={agree:'Zgodne',differ:'Rozbieżne',unavailable:'Nieporównywalne'};
      for(const check of comparison.checks||[])cross.append(row(check.name,label[check.status]||'—'));
      cross.append(el('p','tiny muted','Niezależna kontrola. Reguła BUY / SELL / WAIT bez zmian.'));
      card.append(cross);
    }else card.append(el('p','tiny muted','Gate / Bitget: oczekujemy na nowy odczyt agentów.'));
    card.append(el('p','position-scenario',x.scenario),el('p','tiny muted','Co unieważnia: '+x.invalidation));
    if(x.liquidity){card.append(row('Ekstremum poniżej · 24h',quote(x.liquidity.below,x.liquidity.currency)),row('Ekstremum powyżej · 24h',quote(x.liquidity.above,x.liquidity.currency)));}
    const more=el('details','fold');more.append(el('summary','','Dane i warunki hipotezy'),row('Większe pozycje vs konta (różnica long)',finite(m.topVsAccountsPp)?fmt(m.topVsAccountsPp,1)+' pp':'—'),row('Funding · P10 / P90 (7 dni)',pc(m.fundingP10,4)+' / '+pc(m.fundingP90,4)),row('Fear & Greed · kontekst',finite(m.fearGreed)?m.fearGreed+'/100':'—'),row('SMT',smtLabels[m.smt]?.[0]||'—'));
    if(x.newsReaction){const z=x.newsReaction;more.append(el('h3','','Kurs wokół oficjalnego komunikatu'),safeLink(z.title,z.url),row('Zmiana kursu',pc(z.changePct)),el('p','muted tiny',date(z.from)+' → '+date(z.to)+'; związek czasowy, nie dowód przyczyny.'));}else more.append(el('p','tiny muted','Brak porównywalnego okna czasu komunikatu u źródła.'));
    if(asset==='BTC'&&benchmark)more.append(row('Poprzednie reguły momentum (benchmark)',benchmark.action));
    for(const c of x.checks||[]){const item=el('div','item');item.append(el('strong',c.pass?'positive':'negative',(c.pass?'✓ ':'× ')+c.label),el('p','muted',c.detail));more.append(item);}
    if(asset==='BTC'&&map?.levels?.length){more.append(el('h3','','Modelowa mapa likwidacji CoinGlass'));for(const l of map.levels.slice(0,4))more.append(row(l.market+' · '+fmt(l.price),fmt(l.intensity,1)+' (intensywność)'));}
    more.append(el('p','tiny muted','Źródło: '+x.source+'. Konta nie oznaczają udziału kapitału ani wyłącznie detalu. Większe pozycje nie ujawniają zamiarów funduszy. Ekstrema nie są znanymi cenami stopów; mapa CoinGlass jest opcjonalnym modelem, nie faktem.'));card.append(more);parent.append(card);
  }
}
function renderOutlook(parent,s,stale,historyReady){
  const a=s?.analysis,dec=a?.decision,pos=a?.positioning?.BTC,h=a?.historyComparison;
  const top=el('div','row-between');top.append(el('span','small','BTC · SYGNAŁ'),el('strong',stale?'unknown':actionClass(dec?.action),stale?'—':dec?.action||'WAIT'));parent.append(top);
  if(stale||!pos){parent.append(el('p','muted','Brak aktualnego odczytu. Uruchom agentów.'));return;}
  parent.append(el('h3','position-head',pos.direction==='down'?'Obserwuj scenariusz spadkowy':pos.direction==='up'?'Obserwuj scenariusz wzrostowy':'Kierunek niepotwierdzony'),el('p','muted',dec?.reasons?.[0]||pos.headline));
  if(!h?.archive){parent.append(el('p','tiny muted',historyReady?'Archiwum gotowe — czekamy na pierwszy nowy odczyt agentów.':'Brak modelu archiwalnego. Uruchom workflow „Big Money — historia wieloletnia”.'));return;}
  const arc=h.archive;parent.append(row('Archiwum',arc.from+' → '+arc.toExclusive+' (bez tego dnia)'),el('p','tiny muted',fmt(arc.hoursMatched)+' porównywalnych godzin · pokrycie '+fmt(arc.coverage*100,1)+'%.'));
  if(!h.sample||!h.levels){parent.append(el('p','muted',h.reason));return;}
  const n=h.sample.episodes,lv=h.levels,observed=h.status==='descriptive';
  const reg={crash:'Silny spadek ≥10% / 24h',rally:'Silny wzrost ≥10% / 24h',normal:'Ruch w granicach ±10% / 24h'};
  parent.append(row('Reżim i próba',reg[h.regime]+' · '+n+' epizodów'),el('p','tiny muted','Niepokrywające się okna 24h; nie liczmy wielokrotnie jednego epizodu. '+h.sample.years+' lat z próbami.'));
  for(const [key,label,color] of [['down','Najpierw test '+quote(lv.down,lv.currency),'negative'],['up','Najpierw test '+quote(lv.up,lv.currency),'positive'],['none','Żadna z granic','neutral'],['ambiguous','Obie granice w tej samej godzinie','unknown']]){
    const count=h.sample.first24[key];if(!n||(key==='ambiguous'&&!count))continue;
    const r=el('div','outlook-row');r.append(row(label,observed?fmt(count/n*100,0)+'% ('+count+'/'+n+')':count+'/'+n));
    if(observed){const track=el('div','bartrack outlook-track'),bar=el('span',color);bar.style.width=count/n*100+'%';track.append(bar);r.append(track);}
    parent.append(r);
  }
  parent.append(el('p',observed?'tiny muted':'neutral',h.reason));
  const detail=el('details','fold');detail.append(el('summary','','Próba, ostatni rok i metoda'));
  const t=el('div','table-wrap');table(t,['Rok','Próby','↓ pierwsze','↑ pierwsze','Żadna','Niejasne'],Object.entries(h.sample.byYear).map(([yr,v])=>[yr,v.episodes,v.first24.down,v.first24.up,v.first24.none,v.first24.ambiguous]));detail.append(t);
  const recent=h.sample.recent365;detail.append(row('Ostatnie 365 dni · próby',recent.episodes),row('Ostatnie 365 dni · ↓ / ↑ / brak / niejasne',[recent.first24.down,recent.first24.up,recent.first24.none,recent.first24.ambiguous].join(' / ')),row('Szersza próba, wszystkie reżimy',h.sample.broadEpisodes),row('Głębszy ruch ↓ 6,3% w ciągu 24h',n?h.sample.deep24+'/'+n:'brak prób'),el('p','tiny muted',h.method),el('p','tiny muted','Poziomy ±3,5% są odniesieniami do testu bariery, nie wyznaczonymi stopami, celami ani gwarancją. Zliczamy pierwsze dotknięcie, a nie kierunek zamknięcia. Brak danych nie jest zerem.'));parent.append(detail);
}
function render(payload){
  latestData=payload;const canBrief=!!payload.snapshot?.data;$('#downloadReport').classList.toggle('disabled-link',!canBrief);$('#downloadReport').setAttribute('aria-disabled',String(!canBrief));$('#briefStatus').textContent=canBrief?'Ostatni odczyt '+date(payload.snapshot.observedAt)+' · audyt 7 dni.':'Oczekiwanie na odczyt agentów.';const s=payload.snapshot,d=s?.data,m=d?.market,der=d?.derivatives?.aggregate||d?.derivatives?.venue,ag=d?.derivatives?.aggregate,e=d?.etf,sent=d?.sentiment,analysis=s?.analysis,dec=analysis?.decision,cfg=payload.config;
  const stale=!s||!Number.isFinite(Date.parse(s.observedAt))||Date.now()-Date.parse(s.observedAt)>90*60000||!m||!Number.isFinite(Date.parse(m.priceAt))||Date.now()-Date.parse(m.priceAt)>90*60000;$('#health').className='live '+(stale?'stale':'');$('#health').replaceChildren(el('i'),document.createTextNode(stale?'Brak świeżych danych':'Agenci aktywni'));
  $('#updated').textContent=s?'Ostatni odczyt: '+date(s.observedAt)+' · Europe/Warsaw':'Uruchom workflow „Big Money — agenci BTC” na GitHub.';
  const banner=$('#banner');banner.classList.toggle('hidden',!stale);banner.textContent=!s?'Brak pierwszego raportu. Po konfiguracji uruchom workflow ręcznie.':'Dane niepełne lub starsze niż 90 min. Nie traktuj ich jako aktualnej ceny.';
  renderOutlook(clear('#outlook'),s,stale,payload.historyModelReady);
  renderPositioning(clear('#positioning'),analysis?.positioning,stale,d?.derivatives?.map,analysis?.trendBenchmark);
  set('#btc',m?fmt(m.price)+' '+m.currency:'—');set('#change24',pc(m?.change24h)+' / 24h','change '+cls(m?.change24h));set('#price-source',m?m.source+' · '+date(m.priceAt):'Brak odczytu');
  set('#decision',stale||![2,3].includes(dec?.ruleVersion)?'—':dec?.action||'—','decision '+(stale||![2,3].includes(dec?.ruleVersion)?'unknown':actionClass(dec?.action)));
  set('#decisionReason',stale?'Brak świeżych danych.':![2,3].includes(dec?.ruleVersion)?'Uruchom agentów, aby uzyskać nową ocenę.':dec?.reasons?.[0]||'Uruchom agentów.');
  const checks=clear('#checks');for(const key of ['buy','sell']){checks.append(el('div','small',key.toUpperCase()));for(const c of [2,3].includes(dec?.ruleVersion)?(dec?.checks?.[key]||[]):[]){const item=el('div','check');item.append(el('b',c.pass?'positive':'negative',c.pass?'✓':'×'),el('span','',c.label));checks.append(item);}}
  set('#observationCount',analysis?String(analysis.observations.length):'—');chart(payload.history);
  const metrics=clear('#metrics');const fg=sent?.value,fgLabel=finite(fg)?fg<=25?'Ekstremalny strach':fg<45?'Strach':fg<=55?'Neutralnie':fg<75?'Chciwość':'Ekstremalna chciwość':'Brak danych';
  metrics.append(metric('FEAR & GREED',finite(fg)?fg+'/100':'—',fgLabel,fg<=25?'negative':fg>=75?'positive':'neutral'),metric('ETF · OSTATNIA SESJA',mini(e?.last?.flowUsd),e?e.last.date+' · '+e.source+(e.provisional?' · niepełne dane funduszy':e.stale?' · stare':''):'Brak danych',e?.provisional?'unknown':cls(e?.last?.flowUsd)),metric('FUNDING RATE',pc(der?.fundingPct,5),der?.source||'Brak danych',cls(der?.fundingPct)),metric('LIKWIDACJE 24H',mini(ag?.liquidations24h),ag?finite(ag.long24h)&&finite(ag.short24h)?'Long '+mini(ag.long24h)+' · Short '+mini(ag.short24h):ag.source:'Opcjonalny CoinGlass','negative'));
  const questions=clear('#questions');if(!analysis)empty(questions,'Uruchom aktualnych agentów, aby uzyskać nową ocenę.');for(const [i,q] of (analysis?.questions||[]).entries()){const e=el('div','question');const b=el('div');const h=el('div','row-between');h.append(el('h3','',q.title),el('span',q.status,'●'));b.append(h,el('p','',q.body));e.append(el('div','qnum',i+1),b);questions.append(e);}
  const l=clear('#liquidity');if(!m)empty(l);else{l.append(row('Minimum 24h (świece)',quote(m.low24h,m.currency)),row('Maksimum 24h (świece)',quote(m.high24h,m.currency)),row('Zakres wcześniejszej doby',quote(m.previous24hLow,m.currency)+' – '+quote(m.previous24hHigh,m.currency)));if(m.book){const bar=el('div','bartrack'),b=el('span');b.style.width=m.book.bidShare*100+'%';bar.append(b);l.append(bar,row('Bids / asks (częściowe)',mini(m.book.bidUsd)+' / '+mini(m.book.askUsd)),el('p','tiny muted','Notional w walucie kwotowanej; zlecenia mogą zniknąć.'));for(const w of m.book.walls.slice(0,4))l.append(row((w.side==='bid'?'Bid ':'Ask ')+fmt(w.price),mini(w.notional)));}else l.append(el('p','muted','Brak order book.'));if(d.derivatives?.map){l.append(el('h3','','Mapa modelowa'));for(const q of d.derivatives.map.levels.slice(0,6))l.append(row(q.market+' · '+fmt(q.price),fmt(q.intensity,1)+' intensywność'));}else l.append(el('p','tiny muted','Mapa likwidacji wymaga właściwego planu CoinGlass.'));}
  const alerts=clear('#alerts');if(!payload.alerts.length)empty(alerts,'Brak zapisanych alertów.');for(const a of payload.alerts.filter(a=>!a.key?.startsWith('trade-')).slice(0,8)){const x=el('div','item');x.append(el('strong','alert-'+a.level,a.title),el('p','',a.detail),el('small','muted',date(a.at)));alerts.append(x);}
  renderPair(clear('#pair'),d?.eth,d?.smt,!s||Date.now()-Date.parse(s.observedAt)>90*60000);
  renderNews(clear('#news'),d?.news,!s||Date.now()-Date.parse(s.observedAt)>90*60000);
  const reports=clear('#reportList');if(!payload.reports.length)empty(reports,'Raporty powstaną po wykonaniu Actions w odpowiednim oknie.');for(const r of payload.reports)reports.append(reportCard(r));
  const agents=clear('#agentCards');for(const [title,desc,ok] of [['Market Agent','Cena BTC, świece, wolumen, order book',!!m],['ETH / SMT Agent','Kurs ETH, siła relatywna i porównanie świec',!!d?.eth&&!!d?.smt&&d.smt.status!=='unknown'],['Capital Agent','ETF i przepływy kapitału',!!e&&!e.stale],['Sentiment Agent','Fear & Greed Index',!!sent],['Derivatives Agent','OI, funding, likwidacje',!!der],['Market Positioning','BTC / ETH, konta, OI, różnica spot/futures, funding',!stale&&analysis?.positioning?.BTC?.status!=='unknown'&&!!analysis?.positioning?.BTC],['Gate / Bitget · niezależna kontrola','BTC / ETH, konta long/short, OI i funding',!stale&&['BTC','ETH'].every(asset=>{const x=analysis?.positioning?.[asset]?.comparison;return x&&['aligned','mixed','divergent'].includes(x.status);})],['News Filter','Pochodzenie, świeżość, brak reakcji na plotki',d?.news?.filterVersion===1&&d.news.available>0],['Bitcoin Risk','Komunikaty Core, NSA i analiza Optech',d?.news?.risk?.status!=='unknown'&&!!d?.news?.risk],['Signal Agent','Jawne reguły BUY / SELL / WAIT',!!dec],['Risk & Alert Agent','Ruchy cenowe i alerty',!!s],['Journal Agent','Raporty i audyt tygodnia',!!s]]){const x=el('div','agent');x.append(el('div','tiny '+(ok?'positive':'unknown'),ok?'● Dane dostępne':'○ Brak / częściowe dane'),el('h3','',title),el('p','',desc));agents.append(x);}
  const diag=clear('#diagnostics');if(!d?.diagnostics?.length)empty(diag);else table(diag,['Źródło','Status','Czas','Komunikat'],d.diagnostics.map(x=>[x.url?safeLink(x.name,x.url):x.name,el('span',x.status==='ok'?'positive':x.status==='error'?'negative':'neutral',x.status.toUpperCase()),x.ms!==undefined?x.ms+' ms':'—',x.error||date(x.at)]));

}
let ideaExpiry=null;
function resetIdea(message){clearTimeout(ideaExpiry);clear('#ideaResult').append(el('p','muted',message));}
function renderIdea(result){
  clearTimeout(ideaExpiry);
  if(result.market?.priceAt){const remaining=Date.parse(result.market.priceAt)+300000-Date.now();if(remaining<=0){resetIdea('Kurs jest już nieaktualny. Uruchom ocenę ponownie.');return;}ideaExpiry=setTimeout(()=>resetIdea('Kurs referencyjny jest starszy niż 5 minut. Uruchom ocenę ponownie.'),remaining);}
  const root=clear('#ideaResult'),plan=result.plan,m=result.market,c=m?.currency||'waluta kwotowania';
  const h=el('div','row-between');h.append(el('h2','',result.input.asset+' · '+result.input.direction.toUpperCase()),el('strong',result.status==='WAIT'?'neutral':'positive',result.status));
  root.append(h);
  if(m)root.append(el('p','muted tiny','Kwoty kapitału i limitu przyjęto w walucie '+c+'. Zweryfikuj zgodność z wpisanymi kwotami.'));
  if(m)root.append(el('p','muted tiny','Kurs referencyjny '+m.source+' · '+date(m.priceAt)+' · odczyt na żądanie'));
  if(result.context)root.append(el('p','muted tiny','Kontekst zapisany '+date(result.context.observedAt)+' · BTC '+(result.context.btcSignal||'—')+' · '+(result.context.positioning||'Brak hipotezy pozycjonowania')+' · ETH 24h '+pc(result.context.ethChange24h)+' · SMT '+(smtLabels[result.context.smt]?.[0]||'—')));
  else root.append(el('p','neutral tiny','Brak aktualnego kontekstu agentów.'));
  if(plan){
    const g=el('div','metric-grid idea-metrics');g.append(metric('WEJŚCIE REFERENCYJNE',quote(plan.entry,c)),metric('SL · POZIOM',quote(plan.stop,c),'-'+fmt(plan.stopPercent,2)+'% ruch przeciwny'),metric('TP · POZIOM',quote(plan.target,c),plan.targetPercent!==null?fmt(plan.targetPercent,2)+'% ruch zgodny':'Brak uzasadnionego celu'),metric('R/R',fmt(plan.rr,2),'Po szacowanych kosztach'));root.append(g);
    root.append(row('Wybrana dźwignia','x'+plan.chosen.leverage),row('Ekspozycja nominalna',quote(plan.chosen.notional,c)),row('Szacowana strata przy SL',quote(plan.chosen.estimatedLoss,c)+' ('+fmt(plan.chosen.lossOfMarginPct,1)+'% marży)'),row('Szacowany wynik przy TP',quote(plan.chosen.estimatedGain,c)),row('Maks. wariant w budżecie (tylko model)',plan.maxBudgetLeverage?'x'+plan.maxBudgetLeverage:'Żaden'));
    root.append(el('p','muted tiny','To nie jest rekomendacja maksymalnej dźwigni. Mniejsza ekspozycja zmniejsza planowaną stratę. SL może zostać zrealizowany po gorszej cenie; koszty, funding, likwidacja i luki mogą zwiększyć stratę.'));
    if(result.input.mode==='perpetual'){
      root.append(row('Mark price',quote(m.markPrice,c)),row('Funding na okres',finite(m.fundingRate)?pc(m.fundingRate*100,4):'—'));
      const d=el('details','fold');d.append(el('summary','','Porównanie wariantów x1–x10'));const t=el('div','table-wrap');
      table(t,['Dźwignia','Nominał','Szac. strata SL','W budżecie'],plan.variants.map(v=>['x'+v.leverage,quote(v.notional,c),quote(v.estimatedLoss,c),v.withinBudget?'Tak*':'Nie']));d.append(t,el('p','tiny muted','* Tylko szacowana strata przy realizacji SL; nie weryfikuje ograniczeń platformy, likwidacji ani dostępności danego wariantu.'));root.append(d);
    }
    const checks=el('details','fold');checks.append(el('summary','','Argumenty za i przeciw'));for(const x of result.checks){const q=el('div','item');q.append(el('strong',x.pass?'positive':'negative',(x.pass?'✓ ':'× ')+x.name),el('p','',x.detail));checks.append(q);}root.append(checks);
  }
  for(const reason of result.reasons)root.append(el('p','muted',reason));
  if(result.diagnostics?.some(d=>d.status==='error')){const d=el('details','fold');d.append(el('summary','','Problemy ze źródłami na żądanie'));for(const x of result.diagnostics.filter(d=>d.status==='error')){const q=el('div','item');q.append(el('strong','negative',x.name),el('p','muted',x.error||'Niedostępne'));d.append(q);}root.append(d);}
  root.append(el('p','tiny muted','Poziomy z zamkniętych godzin 1h i reguły SL/TP. Szacunki ze stałą prowizją '+(plan?.feeBps??'—')+' bps i poślizgiem '+(plan?.slippageBps??'—')+' bps na każdą stronę, bez funding. Nie jest to prognozowana rentowność.'));
}
function ideaModeChanged(){
  const futures=$('#ideaMode').value==='perpetual';$('#ideaLeverage').disabled=!futures;
  if(!futures){$('#ideaLeverage').value='1';$('#ideaLiquidation').value='';}
  $('#ideaLiquidationWrap').classList.toggle('hidden',!futures);
}
$('#ideaMode').addEventListener('change',()=>{ideaModeChanged();resetIdea('Parametry zmienione — uruchom ocenę ponownie.');});
for(const selector of ['#ideaIntent','#ideaMargin','#ideaLeverage','#ideaMode'])$(selector).addEventListener('input',()=>{$('#ideaLiquidation').value='';});
$('#ideaForm').addEventListener('input',()=>{resetIdea('Parametry zmienione — uruchom ocenę ponownie.');});
$('#ideaForm').addEventListener('submit',async e=>{
  e.preventDefault();const button=$('#ideaSubmit');button.disabled=true;
  const body={intent:$('#ideaIntent').value,mode:$('#ideaMode').value,leverage:Number($('#ideaLeverage').value),margin:Number($('#ideaMargin').value),risk:Number($('#ideaRisk').value),liquidationPrice:$('#ideaMode').value==='perpetual'&&$('#ideaLiquidation').value?Number($('#ideaLiquidation').value):null};
  const fingerprint=JSON.stringify(body);clearTimeout(ideaExpiry);clear('#ideaResult').append(el('div','empty','Pobieranie kursu i zamkniętych świec…'));
  try{
    const r=await fetch('/api/evaluate',{method:'POST',headers:{'Content-Type':'application/json'},body:fingerprint,cache:'no-store'});
    if(r.status===401){location.reload();return;}const x=await r.json();if(!r.ok)throw new Error(x.error||'Błąd odczytu');
    // Do not display a result for inputs edited while the network request was running.
    const current={intent:$('#ideaIntent').value,mode:$('#ideaMode').value,leverage:Number($('#ideaLeverage').value),margin:Number($('#ideaMargin').value),risk:Number($('#ideaRisk').value),liquidationPrice:$('#ideaMode').value==='perpetual'&&$('#ideaLiquidation').value?Number($('#ideaLiquidation').value):null};
    if(JSON.stringify(current)!==fingerprint){resetIdea('Parametry zmienione — uruchom ocenę ponownie.');return;}
    renderIdea(x);
  }catch(err){clear('#ideaResult').append(el('p','negative',err.message||'Nie udało się przeprowadzić oceny.'));}finally{button.disabled=false;}
});
ideaModeChanged();
$('#downloadReport').addEventListener('click',e=>{if($('#downloadReport').getAttribute('aria-disabled')==='true'){e.preventDefault();return;}$('#briefStatus').textContent='Generowanie raportu. Po pobraniu załącz JSON w rozmowie z ChatGPT.';});
async function load(){const b=$('#refresh');b.disabled=true;try{const r=await fetch('/api/dashboard',{cache:'no-store'});if(r.status===401){location.reload();return;}if(!r.ok)throw new Error('HTTP '+r.status);render(await r.json());}catch(e){const banner=$('#banner');banner.classList.remove('hidden');banner.textContent='Nie można pobrać danych. Sprawdź konfigurację D1 i połączenie.';$('#health').className='live stale';$('#health').replaceChildren(el('i'),document.createTextNode('Błąd połączenia'));}finally{b.disabled=false;}}
$$('.nav button').forEach(b=>b.addEventListener('click',()=>{$$('.nav button').forEach(n=>n.classList.toggle('active',n===b));$$('.tab').forEach(t=>t.classList.toggle('hidden',t.id!==b.dataset.tab));}));
$('#refresh').addEventListener('click',load);load();setInterval(load,60000);
