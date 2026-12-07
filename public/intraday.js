// Independent private Intraday view. No external scripts, API keys, or trading calls.
(()=>{
  const $=s=>document.querySelector(s),root=$('#intraday');
  if(!root)return;
  const e=(tag,cls='',str='')=>{const x=document.createElement(tag);if(cls)x.className=cls;if(str!==''&&str!==null)x.textContent=str;return x;};
  const finite=x=>typeof x==='number'&&Number.isFinite(x);
  const number=(x,d=2)=>finite(x)?x.toLocaleString('pl-PL',{maximumFractionDigits:d}):'—';
  const percent=(x,d=2)=>finite(x)?(x>0?'+':'')+number(x,d)+'%':'—';
  const share=x=>finite(x)?number(x*100,1)+'%':'—';
  const quote=(x,a)=>number(x,a==='BTC'?2:2)+' USDT';
  const clock=t=>finite(t)?new Date(t).toLocaleTimeString('pl-PL',{timeZone:'Europe/Warsaw',hour:'2-digit',minute:'2-digit',second:'2-digit'}):'—';
  const full=t=>finite(t)?new Date(t).toLocaleString('pl-PL',{timeZone:'Europe/Warsaw',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):'—';
  const shortName=s=>s==='CONFIRMED'?'CONFIRMED':s;
  function label(s){return !s||s.phase==='WAIT'?'WAIT':s.phase==='M1 BREAK'?s.side+' · M1 BREAK':s.side+' '+shortName(s.phase);}
  let data=null,busy=false,notify=false,seen=new Set(),first=true,lastError=null,fetchAt=0,serverOffset=0;
  try{notify=localStorage.getItem('bm-intraday-notify')==='1';}catch{}
  const now=()=>Date.now()+serverOffset;
  const visible=()=>!root.classList.contains('hidden');
  const alertButton=$('#idAlerts');
  function notificationLabel(){
    const allowed=typeof Notification!=='undefined'&&Notification.permission==='granted';
    alertButton.textContent=notify&&allowed?'Wyłącz powiadomienia':'Włącz powiadomienia';
    if(typeof Notification==='undefined'){alertButton.disabled=true;alertButton.textContent='Powiadomienia niedostępne';}
  }
  notificationLabel();
  alertButton.addEventListener('click',async ()=>{
    if(notify){notify=false;}else{
      try{notify=(await Notification.requestPermission())==='granted';if(!notify)$('#idNotifyInfo').textContent='Brak zgody na powiadomienia. Zdarzenia nadal są zapisywane w dzienniku.';}catch{notify=false;}
    }
    try{localStorage.setItem('bm-intraday-notify',notify?'1':'0');}catch{}
    notificationLabel();
  });
  function messages(events){
    // No storm of notifications when opening an existing history.
    if(first){events.forEach(x=>seen.add(x.id));first=false;return;}
    for(const ev of [...events].reverse()){
      if(seen.has(ev.id))continue;
      seen.add(ev.id);
      if(now()-ev.at<180000){
        const notice=$('#idLatestAlert');notice.textContent=ev.asset+' · '+ev.side+' '+ev.stage+' · '+clock(ev.at)+' · '+ev.reason;notice.classList.remove('hidden');
      }
      if(notify&&typeof Notification!=='undefined'&&Notification.permission==='granted'&&now()-ev.at<180000&&['WATCH','M1 BREAK','CONFIRMED','INVALIDATED'].includes(ev.stage)){
        try{new Notification('Big Money · '+ev.asset+' '+ev.side+' '+ev.stage,{body:'Poziom '+number(ev.level)+' USDT · '+ev.reason,tag:ev.id,icon:'/favicon.svg'});}catch{}
      }
    }
    if(seen.size>5000)seen=new Set(events.map(x=>x.id));
  }
  const stat=(l,v)=>{const a=e('div','id-stat');a.append(e('span','',l),e('strong','',v));return a;};
  const level=(l,v)=>{const a=e('div','id-level');a.append(e('small','',l),e('strong','',number(v)));return a;};
  function checkList(checks){const a=e('div','id-checks');for(const c of checks||[]){const x=e('div','id-check');x.append(e('b',c.ok?'positive':'unknown',c.ok?'✓':'○'),e('span','',c.label));a.append(x);}return a;}
  function chart(frame,s){
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('viewBox','0 0 500 154');svg.setAttribute('role','img');svg.setAttribute('aria-label','Zamknięte świece M1 i poziomy obserwacji');svg.classList.add('id-chart');
    const p=(frame.chart||[]).filter(x=>finite(x.c)&&finite(x.t)),lines=[{v:s?.level??frame.levels?.low,c:'#eab308',l:'Poziom'},{v:s?.opposite??frame.levels?.high,c:'#8896a8',l:'Druga granica'}].filter(x=>finite(x.v));
    if(p.length<2)return e('div','empty','Brak pełnego wykresu M1');
    const values=p.map(x=>x.c).concat(lines.map(x=>x.v)),lo=Math.min(...values),hi=Math.max(...values),span=hi-lo||1,y=v=>138-(v-lo)/span*118,x=t=>8+(t-p[0].t)/(p.at(-1).t-p[0].t)*484;
    const add=(name,attrs,text)=>{const n=document.createElementNS(svg.namespaceURI,name);for(const[k,v]of Object.entries(attrs))n.setAttribute(k,v);if(text)n.textContent=text;svg.append(n);};
    for(const l of lines){add('line',{x1:8,x2:492,y1:y(l.v),y2:y(l.v),stroke:l.c,'stroke-dasharray':'4 5'});add('text',{x:10,y:Math.max(11,y(l.v)-4),fill:l.c,'font-size':10},l.l+' '+number(l.v));}
    let path='';
    p.forEach((v,i)=>{path+=(i&&v.t-p[i-1].t===60000?' L':' M')+x(v.t)+' '+y(v.c);});
    add('path',{d:path,fill:'none',stroke:'#e9edf5','stroke-width':1.6});add('circle',{cx:x(p.at(-1).t),cy:y(p.at(-1).c),r:3,fill:'#eab308'});
    add('text',{x:8,y:153,fill:'#9aa8bc','font-size':10},clock(p[0].t).slice(0,5));add('text',{x:492,y:153,fill:'#9aa8bc','font-size':10,'text-anchor':'end'},clock(p.at(-1).t).slice(0,5));
    return svg;
  }
  function assetCard(a,f,enabled){
    const card=e('article','card id-asset');
    if(!f){card.append(e('div','small',a+' · INTRADAY'),e('h3','','Oczekiwanie na pierwszy odczyt'),e('p','muted','Po włączeniu monitoringu dane pojawią się automatycznie.'));return card;}
    const s=f.state||{phase:'WAIT'},late=now()-f.at>150000||!f.spotFresh||now()-f.priceAt>150000||!enabled||!!lastError;
    const available=!late&&f.ready;
    const warmup=!late&&!f.ready&&finite(f.contiguousM1)&&!f.levels;
    const status=available?label(s):enabled?(warmup?'ODBUDOWA M1':'BRAK PEŁNYCH DANYCH'):'WSTRZYMANO';
    const color=!available?'wait':s.phase==='WATCH'?'watch':s.phase==='M1 BREAK'?'break':s.phase==='CONFIRMED'?s.side.toLowerCase():'wait';
    const head=e('div','id-asset-head'),left=e('div');left.append(e('span','small',a+' · PERPETUAL'),e('div','id-price',quote(f.price,a)),e('span','tiny muted',(f.priceSource||'Binance spot')+(f.priceTransport==='websocket'?' · WebSocket':f.priceTransport==='rest'?' · REST':'')+' · zamknięcie M1 '+clock(f.priceAt)+(late?' · OSTATNI ZAPIS / NIEAKTUALNE':'')));head.append(left,e('span','id-status '+color,status));card.append(head);
    const steps=e('div','id-steps'),phase=['WATCH','M1 BREAK','CONFIRMED'].indexOf(s.phase);
    [['01 · M15 / M5','WATCH','Budowa hipotezy'],['02 · M1','BREAK','Pierwsze wybicie'],['03 · M5 + M1','CONFIRMED','Retest i flow']].forEach((v,i)=>{
      const cell=e('div','id-step'+(available&&i===phase?' active':available&&i<phase?' done':''));
      cell.append(e('span','',v[0]),e('strong','',v[1]),e('span','',v[2]));steps.append(cell);
    });card.append(steps);
    const next=e('div','id-next'),short=s.side==='SHORT',dir=short?'poniżej':'powyżej',v=number(s.level),threshold=s.level*(1+(short?-1:1)*.0002),op=number(s.opposite);
    let explanation='Czekamy na zgodność pozycjonowania, wzrostu OI i przepływu spot.',detail='Nie ma aktywnego scenariusza; obserwujemy lokalne granice.';
    if(warmup){explanation='Odbudowa ciągłości świec M1: '+Math.min(f.contiguousM1,39)+' / 35–39 min.';detail='Cena jest świeża. Do wyznaczenia aktualnego zakresu potrzebujemy pełnych kolejnych M5; nie odtwarzamy utraconych świec z domysłów.';}
    else if(!available){explanation='Nie potwierdzamy sygnałów na brakujących lub starych danych.';detail=Object.values(f.sources||{}).some(d=>d.status==='limited')?'OKX/Gate ogranicza zapytania (429). Ostatnia znana cena i wykres pozostają widoczne jako nieaktualne. Ponowna próba zgodnie z limitem.':'Ostatni zapis pozostaje widoczny, jeśli został pobrany. Sprawdź status źródeł i monitoringu.';}
    else if(s.phase==='WATCH'){explanation='Czekamy na zamknięcie M1 '+dir+' '+number(threshold)+' USDT.';detail='Poziom hipotezy '+v+' USDT; przeciwna granica '+op+' USDT. To jeszcze nie jest potwierdzenie.';}
    else if(s.phase==='M1 BREAK'){
      explanation=!s.m5At?'Czekamy na zamknięcie M5 '+dir+' '+number(threshold)+' USDT.':!s.retestAt?'Czekamy na nieudany retest M1 poziomu '+v+' USDT po M5.':'Czekamy na zgodną presję z zamkniętej M5 spot po reteście i utrzymanie wybicia.';
      detail='M1 BREAK: '+clock(s.breakAt)+(s.m5At?' · M5: '+clock(s.m5At):'')+(s.retestAt?' · Retest: '+clock(s.retestAt):'')+'.';
    }else if(s.phase==='CONFIRMED'){explanation='Warunki potwierdzenia '+s.side+' zostały spełnione.';detail='Hipoteza może się unieważnić. Obserwacja kierunku, nie polecenie transakcji.';}
    next.append(e('span','small','NA CO CZEKAMY?'),e('strong','',explanation),e('p','',detail));card.append(next);
    const levels=e('div','id-levels');
    if(s.phase!=='WAIT'){levels.append(level('Zamrożony poziom '+s.side,s.level),level('Przeciwna granica',s.opposite));}
    else{levels.append(level('Wsparcie · poprzednie M5',f.levels?.low),level('Opór · poprzednie M5',f.levels?.high));}
    card.append(levels,chart(f,s.phase==='WAIT'?null:s));
    const stats=e('div','id-stat-grid');
    stats.append(stat('M15 · ostatnia pełna świeca',percent(f.m15Move)),stat((f.spotFlowSource||'Spot')+' · kupujący 5m',share(f.spotBuy)),stat((f.futuresFlowSource||'Futures')+' · kupujący 5m',share(f.futuresBuy)),stat('OKX · konta long',share(f.okx?.account)),stat('OKX · OI 15 min',percent(f.okx?.oi15)),stat('Gate · konta long',share(f.gate?.account)),stat('Gate · OI 15 min',percent(f.gate?.oi15)),stat('Gate · likwidacje long / short · 5m',number(f.gate?.longLiq5,0)+' / '+number(f.gate?.shortLiq5,0)+' USDT'));
    card.append(stats,e('p','tiny muted','Koniec przedziału przepływu: spot '+clock(f.spotFlowAt)+' · perpetual '+clock(f.futuresFlowAt)+'.'),e('p','tiny muted','M15 zakres ostatnich 4 zamkniętych świec: '+number(f.m15Range?.low)+' — '+number(f.m15Range?.high)+' USDT. Źródło pozycjonowania: '+(f.primary?.name||'brak')+'.'));
    if(available&&s.phase!=='WAIT')card.append(checkList(f.checks));
    const watch=e('details','fold id-sources');watch.append(e('summary','','Warunki WATCH · LONG i SHORT'));
    for(const side of ['SHORT','LONG'])watch.append(e('p','small',side+' WATCH'),checkList(f.watchChecks?.[side]));card.append(watch);
    const source=e('details','fold id-sources');source.append(e('summary','','Źródła, czasy i opóźnienia'));
    for(const [k,d] of Object.entries(f.sources||{})){
      const max=d.maxAgeMs??(k==='gate'?240000:k.startsWith('okx')?600000:125000),ok=['ok','cached'].includes(d.status)&&finite(d.at)&&now()-d.at<=max&&!lastError;
      const p=e('p','tiny muted');p.append(e('b',ok?'positive':'negative',ok?'✓ ':'○ '),document.createTextNode(d.name+' · '+(d.endpoint||'')+' · '+clock(d.at)+(ok?(d.status==='cached'?' · ostatni pełny przedział':''):(' · '+(d.error||(lastError?'brak bieżącego połączenia':'dane opóźnione'))+(finite(d.retryAt)?' · ponowna próba po '+clock(d.retryAt):'')))));source.append(p);
    }
    source.append(e('p','tiny muted','Odczyt silnika '+clock(f.at)+' · czas Warszawa. Konta nie są wielkością pozycji. Likwidacje tylko Gate.'));card.append(source);
    return card;
  }
  function audit(events){
    const target=$('#idAudit'),summary=$('#idAuditSummary');target.replaceChildren();summary.replaceChildren();
    for(const stage of ['WATCH','M1 BREAK','CONFIRMED']){
      const subset=events.filter(x=>x.stage===stage&&x.priceSource==='OKX '+x.asset+'-USDT-SWAP');
      const scored=subset.filter(x=>x.audit?.[15]?.status==='done');
      const good=scored.filter(x=>x.audit[15].netPct>0).length;
      summary.append(stat(stage+' · OKX (ostatnie 50 zdarzeń)',subset.length+' / '+(scored.length?good+' z '+scored.length+' dodatnich po 15m':'brak ocen 15m')));
    }
    if(!events.length){target.append(e('div','empty','Brak wykrytych zdarzeń. Audyt rozpocznie się przy pierwszym sygnale.'));return;}
    const tab=e('table'),h=e('thead'),r=e('tr');
    ['Czas','Rynek','Etap','Poziom','5m','15m','30m','60m','Powód'].forEach(x=>r.append(e('th','',x)));h.append(r);tab.append(h);
    const body=e('tbody');
    for(const x of events){const row=e('tr');for(const y of [full(x.at),x.priceSource||'Binance spot · '+x.asset,x.side+' '+x.stage,number(x.level)])row.append(e('td','',y));
      for(const m of [5,15,30,60]){const v=x.audit?.[m];row.append(e('td','id-audit-status '+(v?.status==='done'?(v.netPct>=0?'positive':'negative'):'unknown'),v?.status==='done'?percent(v.netPct):v?.status==='pending'?'…':v?.status==='missing'?'brak':'—'));}
      row.append(e('td','id-reason muted',x.reason+(x.levelSource&&x.levelSource!==x.priceSource?' Poziom: '+x.levelSource+'.':'')));body.append(row);}
    tab.append(body);target.append(tab);
  }
  function render(){
    if(!data)return;
    const enabled=data.enabled,complete=enabled&&!lastError&&['BTC','ETH'].every(a=>data.assets?.[a]?.ready&&now()-data.assets[a].at<150000&&now()-data.assets[a].priceAt<150000);
    const running=enabled&&data.lastRun&&now()-data.lastRun.at<150000;
    const health=$('#idHealth');health.className='id-health '+(complete?'ok':enabled?'late':'');health.querySelector('span').textContent=complete?'Świeże dane':!enabled?'Monitoring wyłączony':running?'Dane częściowe ('+['BTC','ETH'].filter(a=>data.assets?.[a]?.ready&&now()-data.assets[a].at<150000&&now()-data.assets[a].priceAt<150000).length+'/2)':'Oczekiwanie / brak odczytu';
    $('#idNavDot').className='id-nav-dot '+(complete?'ok':enabled?'late':'');
    $('#idStart').disabled=busy;$('#idStart').textContent=enabled?'Wstrzymaj monitoring':'Włącz monitoring';
    $('#idRunTitle').textContent=enabled?'Monitoring włączony · 24/7':'Monitoring wyłączony';
    $('#idRunInfo').textContent='Ostatni przebieg: '+full(data.lastRun?.completedAt)+' · Następna próba: '+clock(data.nextAt)+' · Cel: odczyt co minutę.'+(data.stream?' · WebSocket OKX: '+(data.stream.connected?'połączony':data.enabled?'oczekuje na połączenie':'wyłączony')+'.':'');
    const pair=$('#idPair');pair.replaceChildren(...['BTC','ETH'].map(a=>assetCard(a,data.assets?.[a],enabled)));
    audit(data.events||[]);
  }
  function banner(msg){const b=$('#idMessage');b.textContent=msg||'';b.classList.toggle('hidden',!msg);}
  async function load(force=false){
    if(busy||(!force&&Date.now()-fetchAt<(visible()?15000:60000)))return;
    if(!visible()&&!notify&&!force)return;
    busy=true;fetchAt=Date.now();
    try{
      const r=await fetch('/api/intraday/status',{cache:'no-store'});
      if(r.status===401){location.reload();return;}
      const x=await r.json();if(!r.ok)throw Error(x.error||'HTTP '+r.status);
      serverOffset=x.serverTime-Date.now();data=x;lastError=null;messages(x.events||[]);banner('');
    }catch(err){lastError=String(err?.message||err);banner('Błąd połączenia: '+lastError+'. Nie traktuj zapisanych danych jako świeżych.');}
    finally{busy=false;render();}
  }
  $('#idStart').addEventListener('click',async()=>{
    if(!data||busy)return;
    busy=true;$('#idStart').disabled=true;
    try{
      const r=await fetch('/api/intraday/'+(data.enabled?'pause':'start'),{method:'POST',cache:'no-store'});
      if(r.status===401){location.reload();return;}const x=await r.json();if(!r.ok)throw Error(x.error||'HTTP '+r.status);
      data.enabled=x.enabled;banner('');
    }catch(err){banner('Nie udało się zmienić stanu: '+(err.message||err));}
    finally{busy=false;render();load(true);}
  });
  $('#idRefresh').addEventListener('click',()=>load(true));
  document.querySelector('[data-tab="intraday"]').addEventListener('click',()=>load(true));
  $('#refresh').addEventListener('click',()=>{if(visible())load(true);});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&(visible()||notify))load(true);});
  setInterval(()=>{if(visible()||notify)load();},15000);
  if(notify)load(true);
})();
