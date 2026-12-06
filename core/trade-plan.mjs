// Read-only scenario calculator. No position, wallet, orders, or trading keys.
const H=3600000,finite=Number.isFinite;
export function parseIntent(raw){
  const s=String(raw??'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim();
  if(!s||s.length>180||/\b(nie|not|lub|albo|or|bez)\b/.test(s)||s.includes('?'))return {error:'Wpisz pojedynczy zamiar, np. „Chcę kupić BTC teraz” albo „Chcę otworzyć short ETH”.'};
  const btc=/\b(btc|bitcoin)\b/.test(s),eth=/\b(eth|ethereum)\b/.test(s);
  const long=/\b(kup\w*|long\w*|buy)\b/.test(s),short=/\b(short\w*)\b/.test(s);
  if(btc===eth||long===short||/\b(sprzed\w*|sell)\b/.test(s))return {error:'Wskaż jedno aktywo BTC/ETH i jedno działanie kupno/long albo short. Sprzedaż posiadanego spotu nie jest shortem.'};
  return {asset:btc?'BTC':'ETH',direction:long?'long':'short'};
}
export function normalizePlanInput(raw){
  const intent=parseIntent(raw?.intent);
  if(intent.error)return intent;
  const mode=raw?.mode,lev=raw?.leverage,margin=raw?.margin,risk=raw?.risk,liq=raw?.liquidationPrice??null;
  if(!['spot','perpetual'].includes(mode)||!Number.isInteger(lev)||lev<1||lev>10)return {error:'Wybierz spot lub kontrakt liniowy i dźwignię od x1 do x10.'};
  if(mode==='spot'&&(lev!==1||intent.direction!=='long'))return {error:'Spot obsługuje wyłącznie zakup (long) bez dźwigni x1.'};
  if(!finite(margin)||margin<=0||margin>100000000||!finite(risk)||risk<=0||risk>margin)return {error:'Podaj dodatnią kwotę kapitału/marży i limit planowanej straty, nie większy od tej kwoty.'};
  if(liq!==null&&(!finite(liq)||liq<=0))return {error:'Cena likwidacji musi być dodatnia albo pole ma pozostać puste.'};
  return {...intent,mode,leverage:lev,margin,risk,liquidationPrice:mode==='spot'?null:liq};
}
function contiguous(m,count){
  const end=Math.floor(Date.parse(m.asOf)/H)*H;
  if(!finite(end))return null;const map=new Map();
  for(const c of m.candles||[]){if(!finite(c.time)||![c.open,c.close,c.high,c.low].every(x=>finite(x)&&x>0)||c.high<Math.max(c.open,c.close)||c.low>Math.min(c.open,c.close))continue;if(map.has(c.time))return null;map.set(c.time,c);}
  const rows=Array.from({length:count},(_,i)=>map.get(end-(count-i)*H));return rows.every(Boolean)?rows:null;
}
export function calculateTradePlan(input,market,context,cfg,now=Date.now()){
  const out={version:1,input,market:market?{source:market.source,currency:market.currency,price:market.price,priceAt:market.priceAt,markPrice:market.markPrice??null,fundingRate:market.fundingRate??null}:null,status:'WAIT',reasons:[],checks:[],plan:null,context:null};
  const reason=t=>out.reasons.push(t);
  if(!market||!finite(market.price)||market.price<=0||!finite(Date.parse(market.priceAt))||Math.abs(now-Date.parse(market.priceAt))>5*60000||market.mode!==input.mode){reason('Brak świeżego kursu wybranego instrumentu (maks. 5 min). Nie wyznaczamy poziomów.');return out;}
  const rows=contiguous(market,48);
  if(!rows){reason('Brak 48 kolejnych zamkniętych świec 1h. Nie wyznaczamy poziomów i dźwigni.');return out;}
  const last4=rows.slice(-4),prior=rows.slice(0,24),change4h=(last4.at(-1).close/last4[0].open-1)*100,sma4=last4.reduce((s,c)=>s+c.close,0)/4;
  const entry=market.price,long=input.direction==='long',sign=long?1:-1;
  const stop=long?Math.min(Math.min(...last4.map(c=>c.low))*.995,entry*(1-cfg.minStopPercent/100)):Math.max(Math.max(...last4.map(c=>c.high))*1.005,entry*(1+cfg.minStopPercent/100));
  const target=long?Math.max(...prior.map(c=>c.high)):Math.min(...prior.map(c=>c.low));
  const distance=sign*(entry-stop)/entry,targetDistance=sign*(target-entry)/entry;
  const fee=cfg.feeBps/10000,slip=cfg.slippageBps/10000;
  // Illustrative linear-quote contract: fills moved against user on entry and exit, fee charged on both fills.
  const entryFill=entry*(1+sign*slip),stopFill=stop*(1-sign*slip),targetFill=target*(1-sign*slip);
  const lossPerUnit=sign*(entryFill-stopFill)+fee*(entryFill+stopFill),gainPerUnit=sign*(targetFill-entryFill)-fee*(entryFill+targetFill);
  const lossRate=lossPerUnit/entryFill;
  if(!(stop>0&&distance>0&&finite(lossRate)&&lossRate>0)){reason('Niepoprawna geometria SL.');return out;}
  const validTarget=target>0&&targetDistance>0&&gainPerUnit>0;
  const rr=validTarget?gainPerUnit/lossPerUnit:null;
  // Cap by user's stated planned loss, never by desired profits. Funding, gap, liquidation are NOT included.
  const maxMode=input.mode==='spot'?1:10;
  const variants=Array.from({length:maxMode},(_,i)=>{const leverage=i+1,notional=input.margin*leverage,qty=notional/entryFill,loss=qty*lossPerUnit;return {leverage,notional,estimatedLoss:loss,estimatedGain:validTarget?qty*gainPerUnit:null,lossOfMarginPct:loss/input.margin*100,withinBudget:loss<=input.risk+1e-8};});
  const chosen=variants.find(v=>v.leverage===input.leverage),max=variants.filter(v=>v.withinBudget).at(-1)?.leverage??0;
  const liq=input.liquidationPrice;
  const liqBuffer=liq!==null?sign*(stop-liq)/entry:null;
  const liqCheck=input.mode==='spot'?'not-applicable':liq===null?'unknown':liqBuffer>Math.max(.005,slip*2)?'provided-buffer':'too-close';
  const freshContext=!!context&&finite(Date.parse(context.observedAt))&&now>=Date.parse(context.observedAt)&&now-Date.parse(context.observedAt)<=90*60000;
  const risk=freshContext?context.data?.news?.risk:null;
  const confirmedRisk=freshContext&&context.data?.news?.filterVersion===1&&risk&&['watch','no-signal'].includes(risk.status);
  const f=market.flow4h,flow=finite(f?.buyShare)&&f.hours===4&&Date.parse(f.endAt)===Math.floor(Date.parse(market.asOf)/H)*H?f.buyShare:null;
  const check=(name,pass,detail)=>out.checks.push({name,pass:pass===true,detail});
  if(cfg.positioning){
    const pos=freshContext&&now-Date.parse(context.observedAt)<=45*60000?context.analysis?.positioning?.[input.asset]:null;
    const sameWindow=pos?.metrics?.flowEndAt===new Date(Math.floor(Date.parse(market.asOf)/H)*H).toISOString();
    const sameVenue=market.source?.startsWith('Binance ')&&market.currency==='USDT';
    const match=sameWindow&&sameVenue&&!pos?.source?.startsWith('OKX ')&&pos?.version===1&&pos.direction===(long?'up':'down');
    check('Wcześniejsza hipoteza pozycjonowania',match,pos?.headline||'Brak odczytu pozycjonowania (maks. 45 min, to samo zamknięte okno 4h).');
    check('Rozbieżność spot/futures',match&&pos.confirmed===true,'Kontekst: '+(pos?.scenario||'Brak dowodów na możliwą nierównowagę.'));
    const expectedBuy=input.mode==='spot'?long:!long;
    check('Bieżący wolumen zgodny z hipotezą',sameVenue&&finite(flow)&&(expectedBuy?flow>=cfg.positioning.flowShare:flow<=1-cfg.positioning.flowShare),finite(flow)?'Kupujący '+(flow*100).toFixed(1)+'% ('+(input.mode==='spot'?'spot':'kontrakt')+').':'Brak porównywalnych danych wolumenu.');
  }else{
    check('Kierunek 4h i SMA4',long?change4h>=cfg.minFourHourChange&&entry>=sma4:change4h<=-cfg.minFourHourChange&&entry<sma4,'Zmiana 4h '+change4h.toFixed(2)+'%; SMA4 '+sma4.toFixed(2)+'.');
    check('Przewaga agresywnego wolumenu',finite(flow)&&(long?flow>=cfg.minSpotBuyShare:flow<=1-cfg.minSpotBuyShare),finite(flow)?'Kupujący '+(flow*100).toFixed(1)+'% ('+(input.mode==='spot'?'spot':'kontrakt')+').':'Brak porównywalnych danych wolumenu.');
  }
  check('Kontrola newsów BTC (kontekst rynku)',confirmedRisk,risk?.reason||'Brak świeżego monitoringu komunikatów. Nie jest to analiza bezpieczeństwa ETH.');
  if(input.asset==='BTC'&&long){const e=freshContext?context.data?.etf:null;check('ETF BTC',!!e&&!e.stale&&finite(e.last?.flowUsd)&&e.last.flowUsd>=cfg.minEtfFlowUsd,e?.last?'Ostatnia sesja '+e.last.date+': '+e.last.flowUsd+' USD.':'Brak danych.');}
  check('R/R i odległość SL',rr!==null&&rr>=cfg.minRR&&distance*100<=cfg.maxStopPercent,rr===null?'Nie znaleziono TP po właściwej stronie wejścia.':'R/R po szacowanych kosztach '+rr.toFixed(2)+'.');
  check('Limit planowanej straty',chosen.withinBudget,'Szacunek przy SL '+chosen.estimatedLoss.toFixed(2)+' '+market.currency+'; limit '+input.risk+' '+market.currency+'.');
  if(input.mode==='perpetual'){
    check('Mark price i funding',market.markPrice>0&&finite(market.fundingRate),'Funding na okres '+(finite(market.fundingRate)?(market.fundingRate*100).toFixed(4)+'% (nie uwzględniono w stratach)':'brak')+'.');
    check('Likwidacja dla wybranego wariantu',liqCheck==='provided-buffer',liqCheck==='unknown'?'Podaj cenę likwidacji z kalkulatora platformy dla tej samej pozycji i dźwigni.':liqCheck==='too-close'?'SL nie ma założonego bufora 0,5% ceny wejścia przed likwidacją.':'Podana cena daje modelowy bufor; nie gwarantuje wykonania SL.');
  }
  out.context=freshContext?{observedAt:context.observedAt,btcSignal:context.analysis?.decision?.action??null,smt:context.data?.smt?.status??null,positioning:context.analysis?.positioning?.[input.asset]?.headline??null,ethChange24h:finite(context.data?.eth?.change24h)?context.data.eth.change24h:null,risk:risk?.status??null}:null;
  out.plan={entry,stop,target:validTarget?target:null,stopPercent:distance*100,targetPercent:validTarget?targetDistance*100:null,rr,chosen,maxBudgetLeverage:max,variants,liquidationCheck:liqCheck,liquidationBufferPercent:liqBuffer!==null?liqBuffer*100:null,feeBps:cfg.feeBps,slippageBps:cfg.slippageBps};
  out.status=out.checks.every(c=>c.pass)?'WARUNKI SPEŁNIONE':'WAIT';
  if(!chosen.withinBudget)reason(max?'Przy podanej marży x'+input.leverage+' przekracza budżet straty. W modelu limit wynosi x'+max+' (bez finansowania i likwidacji).':'Nawet x1 przekracza budżet straty; zmniejsz założoną kwotę ekspozycji albo zrezygnuj z tego scenariusza.');
  if(!validTarget)reason('Brak uzasadnionego TP z poprzedniego zakresu; nie wymyślamy poziomu.');
  for(const c of out.checks.filter(c=>!c.pass))reason(c.name+': '+c.detail);
  if(out.status==='WARUNKI SPEŁNIONE')reason('Wszystkie jawne warunki tego przykładowego scenariusza spełnione; nie jest to potwierdzona przewaga ani rekomendacja zawarcia transakcji.');
  return out;
}
