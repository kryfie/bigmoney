// Intraday v1.1: deterministic, forward-only hypotheses. UTC epoch milliseconds.
export const MIN=60_000;
export const ASSETS=['BTC','ETH'];
export const RULES=Object.freeze({
  revision:'intraday-1.1', accountShare:0.60, oi15Pct:0.25, spotShare:0.48,
  divergence:0.03, breakPct:0.02, retestPct:0.08,
  watchMinutes:60, breakMinutes:30, confirmedMinutes:60, cooldownMinutes:5,
  maxSpotAgeMs:125_000, maxGateAgeMs:240_000, maxOkxAgeMs:600_000, maxFlowAgeMs:480_000,
  auditMinutes:[5,15,30,60], costPct:0.10, retentionDays:7
});
const last=a=>a.at(-1);
const valid=x=>typeof x==='number'&&Number.isFinite(x);
const positive=x=>valid(x)&&x>0;
const n=x=>x===null||x===undefined||x===''?null:Number.isFinite(Number(x))?Number(x):null;
const change=(a,b)=>positive(a)&&positive(b)?(b/a-1)*100:null;
const share=(buy,vol)=>positive(vol)&&valid(buy)&&buy>=0&&buy<=vol?buy/vol:null;
const ratio=x=>valid(x)&&x>=0?x/(1+x):null;
const uniqueSorted=rows=>[...new Map(rows.map(x=>[x.t,x])).values()].sort((a,b)=>a.t-b.t);
export function parseCandles(raw,now){
  if(!Array.isArray(raw))return [];
  return uniqueSorted(raw.flatMap(r=>{
    if(!Array.isArray(r)||r.length<11)return [];
    const [start,o,h,l,c,,end,v,,,b]=r.map(n);
    if(!Number.isSafeInteger(start)||start%MIN!==0||end!==start+MIN-1||end>=now||![o,h,l,c].every(positive)||h<Math.max(o,c)||l>Math.min(o,c)||!valid(v)||v<0||!valid(b)||b<0||b>v)return [];
    return [{t:start+MIN,o,h,l,c,v,b}];
  }));
}
// OKX contract candles contain total volume, not taker buy volume.
export function parseOKXCandles(raw,now){
  if(raw?.code!=='0'||!Array.isArray(raw.data))return [];
  return uniqueSorted(raw.data.flatMap(r=>{
    if(!Array.isArray(r)||r.length<9||r[8]!=='1')return [];
    const [start,o,h,l,c,,,v]=r.map(n);
    if(!Number.isSafeInteger(start)||start%MIN||start+MIN>now||![o,h,l,c].every(positive)||h<Math.max(o,c)||l>Math.min(o,c)||!valid(v)||v<0)return [];
    return [{t:start+MIN,o,h,l,c,v,b:null}];
  }));
}
// Rubik: [time, sell volume, buy volume]. Only completed 5m intervals.
// Do not fabricate a buy/sell split from OHLCV or zero-volume buckets.
export function parseOKXFlow(raw,now){
  if(raw?.code!=='0'||!Array.isArray(raw.data))return [];
  return uniqueSorted(raw.data.flatMap(r=>{
    if(!Array.isArray(r)||r.length<3)return [];
    const [t,s,b]=r.map(n);
    if(!Number.isSafeInteger(t)||t%(5*MIN)||t+5*MIN>now||!valid(s)||s<0||!valid(b)||b<0)return [];
    return [{t:t+5*MIN,share:share(b,b+s)}];
  }));
}
export function aggregate(rows,minutes){
  const step=minutes*MIN,buckets=new Map();
  for(const x of rows){const t=Math.ceil(x.t/step)*step;if(!buckets.has(t))buckets.set(t,[]);buckets.get(t).push(x);}
  return [...buckets.entries()].flatMap(([t,a])=>{
    if(a.length!==minutes||a.some((x,i)=>x.t!==t-(minutes-1-i)*MIN))return [];
    return [{t,o:a[0].o,h:Math.max(...a.map(x=>x.h)),l:Math.min(...a.map(x=>x.l)),c:last(a).c,v:a.reduce((s,x)=>s+x.v,0),b:a.every(x=>valid(x.b))?a.reduce((s,x)=>s+x.b,0):null}];
  }).sort((a,b)=>a.t-b.t);
}
function contiguousTail(rows,count,end=last(rows)?.t){
  const a=rows.filter(x=>x.t<=end).slice(-count);
  return a.length===count&&a.every((x,i)=>x.t===end-(count-1-i)*MIN)?a:[];
}
function flow(rows){return rows.length&&rows.every(x=>valid(x.b)&&valid(x.v))?share(rows.reduce((s,x)=>s+x.b,0),rows.reduce((s,x)=>s+x.v,0)):null;}
export function parseGate(raw,now){
  if(!Array.isArray(raw))return [];
  return uniqueSorted(raw.flatMap(r=>{
    const t=n(r?.time)*1000,oi=n(r?.open_interest),a=ratio(n(r?.lsr_account));
    if(!Number.isSafeInteger(t)||t%MIN||t+MIN>now||!positive(oi)||a===null)return [];
    const liq=v=>{const x=n(v);return valid(x)&&x>=0?x:null;};
    return [{t:t+MIN,oi,account:a,longLiq:liq(r.long_liq_usd_new??r.long_liq_usd),shortLiq:liq(r.short_liq_usd_new??r.short_liq_usd)}];
  }));
}
export function parseOKX(raw,now){
  if(raw?.code!=='0'||!Array.isArray(raw.data))return [];
  return uniqueSorted(raw.data.flatMap(r=>{
    if(!Array.isArray(r))return [];
    const t=n(r[0]),value=n(r[1]);
    // Rubik timestamps: use only the completed five-minute bucket.
    return Number.isSafeInteger(t)&&t%(5*MIN)===0&&t+5*MIN<=now&&valid(value)&&value>=0?[{t:t+5*MIN,value}]:[];
  }));
}
function oiMove(rows,step,minutes=15){
  const x=last(rows),count=minutes/step+1;
  if(!x)return null;
  const a=rows.slice(-count);
  if(a.length!==count||a.some((r,i)=>r.t!==x.t-(count-1-i)*step*MIN))return null;
  return change(a[0].oi,x.oi);
}
function venueGate(rows,now){
  const x=last(rows),fresh=!!x&&now-x.t<=RULES.maxGateAgeMs;
  const a=contiguousTail(rows,5,x?.t),sum=k=>a.length===5&&a.every(r=>valid(r[k]))?a.reduce((s,r)=>s+r[k],0):null;
  return {at:x?.t??null,fresh,account:fresh?x.account:null,oi15:fresh?oiMove(rows,1):null,
    longLiq5:fresh?sum('longLiq'):null,shortLiq5:fresh?sum('shortLiq'):null};
}
function venueOKX(oi,accounts,now){
  const t=last(oi)?.t??null,at=last(accounts)?.t??null,fresh=t!==null&&at!==null&&now-t<=RULES.maxOkxAgeMs&&now-at<=RULES.maxOkxAgeMs&&Math.abs(t-at)<=5*MIN;
  return {at:t,accountAt:at,fresh,account:fresh?ratio(last(accounts).value):null,oi15:fresh?oiMove(oi.map(x=>({t:x.t,oi:x.value})),5):null};
}
function range(candles,count,step){
  const a=candles.slice(-count);
  if(a.length!==count||a.some((c,i)=>i&&c.t-a[i-1].t!==step*MIN))return null;
  return {low:Math.min(...a.map(x=>x.l)),high:Math.max(...a.map(x=>x.h)),at:last(a).t};
}
export function marketFrame({spot=[],priceCandles=spot,futures=[],spotFlow=null,futuresFlow=null,priceSource='Binance spot',spotFlowSource='Binance spot',futuresFlowSource='Binance USD-M',gate=[],okxOI=[],okxAccounts=[],sources={}},now){
  const c=last(priceCandles),m5=aggregate(priceCandles,5),m15=aggregate(priceCandles,15),five=last(m5),fifteen=last(m15);
  const recent=c?contiguousTail(priceCandles,5,c.t):[],previous=c?contiguousTail(priceCandles,5,c.t-5*MIN):[];
  const future=c?contiguousTail(futures,5,c.t):[];
  // Levels are the previous 30 completed minutes (exclude most recent complete M5).
  const levels=range(m5.slice(0,-1),6,5);
  // Separate contract price from spot flow. Compare only the same closed 5m bucket.
  const sp=spotFlow===null?null:last(spotFlow.filter(x=>x.t<=now));
  const sfFresh=!!sp&&now-sp.t<=RULES.maxFlowAgeMs;
  const fp=futuresFlow===null?null:futuresFlow.find(x=>sfFresh&&x.t===sp.t);
  const spotBuy=spotFlow===null?flow(recent):sfFresh?sp.share:null;
  const priorBuy=spotFlow===null?flow(previous):sfFresh?spotFlow.find(x=>x.t===sp.t-5*MIN)?.share??null:null;
  const futuresBuy=futuresFlow===null?flow(future):fp?.share??null;
  const spotFlowAt=spotFlow===null?(valid(spotBuy)?c?.t??null:null):sp?.t??null;
  const futuresFlowAt=futuresFlow===null?(valid(futuresBuy)?c?.t??null:null):fp?.t??null;
  const okx=venueOKX(okxOI,okxAccounts,now),gt=venueGate(gate,now);
  const eligible=x=>x.fresh&&valid(x.account)&&valid(x.oi15);
  const primary=eligible(okx)?{name:'OKX',...okx}:eligible(gt)?{name:'Gate',...gt}:null;
  const other=primary?.name==='OKX'?gt:okx;
  const m15range=range(m15,4,15);
  let contiguousM1=0;
  for(let i=priceCandles.length-1;i>=0;i--){if(i<priceCandles.length-1&&priceCandles[i+1].t-priceCandles[i].t!==MIN)break;contiguousM1++;}
  // Do not pick older completed M5 ranges across a gap in the stream.
  const currentLevels=levels&&five&&levels.at===five.t-5*MIN?levels:null;
  const spotFresh=!!c&&now-c.t<=RULES.maxSpotAgeMs;
  return {at:now,revision:RULES.revision,price:c?.c??null,priceAt:c?.t??null,priceSource,spotFlowSource,futuresFlowSource,spotFlowAt,futuresFlowAt,flowWindow:spotFlow===null?'rolling':'closed-5m',spotFresh,latest:c??null,
    m5:five??null,m15:fifteen??null, m15Range:m15range,
    m15Move:fifteen?change(fifteen.o,fifteen.c):null,levels:currentLevels,contiguousM1,
    spotBuy,priorBuy,futuresBuy,okx,gate:gt,primary,other,
    ready:!!(spotFresh&&currentLevels&&recent.length===5&&valid(spotBuy)&&(spotFlow===null||sp?.t<=c.t)&&primary&&five&&fifteen&&now-five.t<=7*MIN&&now-fifteen.t<=17*MIN),
    sources,chart:priceCandles.slice(-90).map(x=>({t:x.t,c:x.c})),candles:priceCandles};
}
export function watchChecks(frame,side){
  const isShort=side==='SHORT',p=frame.primary,a=p?.account,spot=frame.spotBuy,fut=frame.futuresBuy,prior=frame.priorBuy,other=frame.other;
  const crowded=valid(a)&&(isShort?a>=RULES.accountShare:a<=1-RULES.accountShare);
  const growing=valid(p?.oi15)&&p.oi15>=RULES.oi15Pct;
  const pressure=valid(spot)&&(isShort?spot<=RULES.spotShare:spot>=1-RULES.spotShare);
  const divergence=valid(spot)&&((valid(fut)&&(isShort?fut-spot:spot-fut)>=RULES.divergence)||(valid(prior)&&(isShort?prior-spot:spot-prior)>=RULES.divergence));
  const conflict=other?.fresh&&valid(other.account)&&(isShort?other.account<=1-RULES.accountShare:other.account>=RULES.accountShare);
  return [
    {key:'crowd',ok:crowded,label:isShort?'Przewaga kont long':'Przewaga kont short'},
    {key:'oi',ok:growing,label:'OI rośnie ≥ 0,25% / 15 min'},
    {key:'spot',ok:pressure,label:isShort?'Spot: kupujący ≤ 48%':'Spot: kupujący ≥ 52%'},
    {key:'div',ok:divergence,label:'Rozbieżność spot/futures lub zmiana udziału spot ≥ 3 pp'},
    {key:'venue',ok:!conflict,label:conflict?'Druga giełda wskazuje przeciwną przewagę':'Brak przeciwnej skrajnej przewagi na dostępnej drugiej giełdzie'}
  ];
}
function stageEvent(asset,s,stage,frame,reason,from=null){
  return {id:asset+'-'+s.id+'-'+stage,asset,side:s.side,stage,from,at:frame.at,priceAt:frame.priceAt,price:frame.price,level:s.level,opposite:s.opposite,venue:s.venue,revision:RULES.revision,priceSource:frame.priceSource??'Binance spot',levelSource:s.priceSource??'Binance spot',reason,
    evidence:{m1:frame.latest,m5:frame.m5,m15:frame.m15,spotBuy:frame.spotBuy,futuresBuy:frame.futuresBuy,spotFlowSource:frame.spotFlowSource,futuresFlowSource:frame.futuresFlowSource,spotFlowAt:frame.spotFlowAt,futuresFlowAt:frame.futuresFlowAt,okx:frame.okx,gate:frame.gate,breakAt:s.breakAt??null,m5At:s.m5At??null,retestAt:s.retestAt??null},audit:['WATCH','M1 BREAK','CONFIRMED'].includes(stage)?Object.fromEntries(RULES.auditMinutes.map(h=>[h,{status:'pending'}])):null};
}
const below=(p,level,pct=RULES.breakPct)=>p<level*(1-pct/100);
const above=(p,level,pct=RULES.breakPct)=>p>level*(1+pct/100);
export function advance(asset,previous,frame){
  let s=previous?{...previous}:{phase:'WAIT',lastBar:null,cooldownUntil:0};
  const events=[];
  const terminate=(stage,reason)=>{
    events.push(stageEvent(asset,s,stage,frame,reason,s.phase));
    s={phase:'WAIT',lastBar:s.lastBar,cooldownUntil:frame.at+RULES.cooldownMinutes*MIN};
  };
  if(!frame.spotFresh||!frame.latest)return {state:s,events}; // displayed as unavailable; no synthetic transitions
  const c=frame.latest;
  if(s.phase!=='WAIT'&&(s.priceSource??'Binance spot')!==(frame.priceSource??'Binance spot')){
    // Levels from another instrument cannot be evaluated against the current price.
    terminate('INVALIDATED','Zmieniono instrument referencyjny. Nie porównujemy poziomów różnych rynków.');
    s.lastBar=c.t;
    return {state:s,events};
  }
  if(c.t<= (s.lastBar??0))return {state:s,events};
  const gap=s.lastBar!==null&&c.t-s.lastBar>MIN;s.lastBar=c.t;
  if(s.phase!=='WAIT'){
    const short=s.side==='SHORT',cross=short?below(c.c,s.level):above(c.c,s.level);
    const recovered=short?above(c.c,s.level,RULES.retestPct):below(c.c,s.level,RULES.retestPct);
    const outside=short?above(c.c,s.opposite):below(c.c,s.opposite);
    if(gap){terminate('INVALIDATED','Przerwa w obserwacji M1; nie odtwarzamy sygnału po fakcie.');return {state:s,events};}
    if(outside){terminate('INVALIDATED','Zamknięcie poza przeciwną granicą zamrożonego zakresu.');return {state:s,events};}
    const limit=s.phase==='WATCH'?RULES.watchMinutes:s.phase==='M1 BREAK'?RULES.breakMinutes:RULES.confirmedMinutes;
    if(frame.at-s.phaseAt>=limit*MIN){terminate('EXPIRED','Upłynął czas ważności etapu.');return {state:s,events};}
    if(!frame.ready){terminate('INVALIDATED','Utrata pełnych danych potrzebnych do bieżącej oceny.');return {state:s,events};}
    // Do not change direction or levels within an episode.
    if(s.phase==='WATCH'&&cross){
      s={...s,phase:'M1 BREAK',phaseAt:frame.at,breakAt:c.t, m5At:null,retestAt:null,recovery:0};
      events.push(stageEvent(asset,s,'M1 BREAK',frame,'Pierwsze zamknięcie M1 poza zamrożonym poziomem.','WATCH'));
      return {state:s,events};
    }
    if(s.phase==='M1 BREAK'||s.phase==='CONFIRMED'){
      s.recovery=recovered?(s.recovery??0)+1:0;
      if(recovered&&s.phase==='M1 BREAK')s.retestAt=null;
      if(s.recovery>=2){terminate('INVALIDATED','Dwa kolejne zamknięcia M1 po odzyskaniu poziomu.');return {state:s,events};}
    }
    if(s.phase==='M1 BREAK'){
      const m5=frame.m5;
      if(!s.m5At&&m5?.t>=s.breakAt&&m5.t<=c.t&&(short?below(m5.c,s.level):above(m5.c,s.level)))s.m5At=m5.t;
      // Retest must be a NEW closed M1 strictly after the confirming M5.
      if(s.m5At&&!s.retestAt&&c.t>s.m5At&&cross&&
        (short?c.h>=s.level*(1-RULES.retestPct/100)&&c.h<=s.level*(1+RULES.retestPct/100):
               c.l<=s.level*(1+RULES.retestPct/100)&&c.l>=s.level*(1-RULES.retestPct/100)))s.retestAt=c.t;
      const pressure=valid(frame.spotBuy)&&(short?frame.spotBuy<=RULES.spotShare:frame.spotBuy>=1-RULES.spotShare);
      if(s.m5At&&s.retestAt&&cross&&pressure&&(frame.flowWindow!=='closed-5m'||(valid(frame.spotFlowAt)&&frame.spotFlowAt>=s.retestAt))){
        s={...s,phase:'CONFIRMED',phaseAt:frame.at};
        events.push(stageEvent(asset,s,'CONFIRMED',frame,'M5 poza poziomem, nieudany retest M1 i zgodny przepływ spot.','M1 BREAK'));
      }
    }
    return {state:s,events};
  }
  if(!frame.ready||gap||frame.at<s.cooldownUntil)return {state:s,events};
  for(const side of ['SHORT','LONG']){
    const short=side==='SHORT',level=short?frame.levels.low:frame.levels.high,opposite=short?frame.levels.high:frame.levels.low;
    if(!watchChecks(frame,side).every(x=>x.ok)||(short?c.c<=level||c.c>=opposite:c.c>=level||c.c<=opposite))continue;
    s={phase:'WATCH',side,id:String(c.t),level,opposite,venue:frame.primary.name,priceSource:frame.priceSource??'Binance spot',phaseAt:frame.at,watchAt:c.t,lastBar:c.t,cooldownUntil:0};
    events.push(stageEvent(asset,s,'WATCH',frame,'Przewaga kont, rosnący OI i rozbieżność przepływu. Kierunek niepotwierdzony.','WAIT'));
    break;
  }
  return {state:s,events};
}
// Audit measures the same reference instrument, not executed orders or stop/target tests.
export function updateAudit(event,candles,now,priceSource='Binance spot'){
  if(!event.audit||!positive(event.price)||!valid(event.priceAt))return event;
  const map=new Map((event.priceSource??'Binance spot')===priceSource?candles.map(x=>[x.t,x]):[]);
  let changed=false;const audit={...event.audit};
  for(const h of RULES.auditMinutes){
    if(audit[h]?.status!=='pending')continue;
    const t=event.priceAt+h*MIN,x=map.get(t);
    if(x&&t<=now){const gross=(event.side==='SHORT'?-1:1)*change(event.price,x.c);audit[h]={status:'done',at:t,price:x.c,grossPct:gross,netPct:gross-RULES.costPct};changed=true;}
    else if(now>t+90*MIN){audit[h]={status:'missing',at:t};changed=true;}
  }
  return changed?{...event,audit}:event;
}
export function displayFrame(frame,state){
  const {candles,...data}=frame;
  const short=state.side==='SHORT';
  const checks=state.phase==='WAIT'?null:[
    {label:'Zamknięcie M1 poza poziomem',ok:!!state.breakAt},
    {label:'Zamknięcie M5 poza poziomem',ok:!!state.m5At},
    {label:'Nieudany retest M1 po zamknięciu M5',ok:!!state.retestAt},
    {label:short?'Przewaga sprzedających spot (5 min)':'Przewaga kupujących spot (5 min)',ok:valid(frame.spotBuy)&&(short?frame.spotBuy<=RULES.spotShare:frame.spotBuy>=1-RULES.spotShare)&&(frame.flowWindow!=='closed-5m'||(!!state.retestAt&&valid(frame.spotFlowAt)&&frame.spotFlowAt>=state.retestAt))}
  ];
  return {...data,state,checks,watchChecks:{SHORT:watchChecks(frame,'SHORT'),LONG:watchChecks(frame,'LONG')}};
}
