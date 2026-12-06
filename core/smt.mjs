// SMT-inspired observation based on aligned closed hourly spot candles.
// No prediction or automatic trade is inferred from this measurement.
const H=3600000, finite=Number.isFinite;
export const pairVenue=m=>m?.source?.startsWith('Binance ')?'Binance':m?.source?.startsWith('Coinbase ')?'Coinbase':m?.source?.startsWith('OKX ')?'OKX':null;
const valid=c=>c&&finite(c.time)&&c.time%H===0&&[c.open,c.high,c.low,c.close].every(x=>finite(x)&&x>0)&&c.low<=Math.min(c.open,c.close)&&c.high>=Math.max(c.open,c.close);
const change=(v,base)=>(v/base-1)*100;
function exactWindow(rows,end,count){
  const map=new Map();
  for(const c of rows||[]){if(valid(c)&&c.time<end){if(map.has(c.time))return null;map.set(c.time,c);}}
  const out=Array.from({length:count},(_,i)=>map.get(end-(count-i)*H));
  return out.every(Boolean)?out:null;
}
export function pearson(a,b){
  if(a.length!==b.length||a.length<2||![...a,...b].every(finite))return null;
  const ma=a.reduce((s,x)=>s+x,0)/a.length,mb=b.reduce((s,x)=>s+x,0)/b.length;
  let aa=0,bb=0,ab=0;
  for(let i=0;i<a.length;i++){const x=a[i]-ma,y=b[i]-mb;aa+=x*x;bb+=y*y;ab+=x*y;}
  return aa>1e-20&&bb>1e-20?Math.max(-1,Math.min(1,ab/Math.sqrt(aa*bb))):null;
}
const returns=c=>c.slice(1).map((x,i)=>Math.log(x.close/c[i].close));
function range(c,margin){
  const base=c.slice(0,24),recent=c.slice(24);
  const low=Math.min(...base.map(x=>x.low)),high=Math.max(...base.map(x=>x.high));
  const recentLow=Math.min(...recent.map(x=>x.low)),recentHigh=Math.max(...recent.map(x=>x.high));
  // A break must exceed the configured margin; an ambiguous tiny breach is NOT "held".
  return {low,high,recentLow,recentHigh,
    brokeLow:recentLow<low*(1-margin),heldLow:recentLow>=low,
    brokeHigh:recentHigh>high*(1+margin),heldHigh:recentHigh<=high,
    close:c.at(-1).close};
}
export function comparePair(btc,eth,now=Date.now(),cfg={}){
  const margin=(cfg.smtBreakMarginPercent??0.1)/100,minCorr=cfg.smtMinCorrelation??0.6;
  const venue=pairVenue(btc),end=Math.floor(now/H)*H;
  const missing=reason=>({version:1,status:'unknown',reason,source:venue??null,asOf:new Date(end).toISOString(),marginPercent:margin*100,minCorrelation:minCorr});
  if(!venue||venue!==pairVenue(eth)||!btc?.currency||btc.currency!==eth?.currency)return missing('Brak wspólnej giełdy lub waluty kwotowania BTC i ETH.');
  const b=exactWindow(btc.candles,end,28),e=exactWindow(eth.candles,end,28);
  if(!b||!e)return missing('Brak 28 kolejnych, zsynchronizowanych zamkniętych świec 1h.');
  const br=range(b,margin),er=range(e,margin),corr=pearson(returns(b.slice(-25)),returns(e.slice(-25)));
  const ratio=er.close/br.close,prior=e.at(-25).close/b.at(-25).close;
  const draft={version:1,source:venue,currency:btc.currency,asOf:new Date(end).toISOString(),marginPercent:margin*100,minCorrelation:minCorr,correlation:corr,correlationHours:24,
    ethBtcRatio:ratio,relative24h:change(ratio,prior),btc:br,eth:er};
  const lows=br.brokeLow&&er.heldLow?'BTC':er.brokeLow&&br.heldLow?'ETH':null;
  const highs=br.brokeHigh&&er.heldHigh?'BTC':er.brokeHigh&&br.heldHigh?'ETH':null;
  if(corr===null||corr<minCorr)return {...draft,status:'weak-correlation',reason:'Za słaba lub nieokreślona korelacja godzinowych zwrotów; pomijamy interpretację SMT.'};
  if(lows&&highs)return {...draft,status:'mixed',reason:'Rozbieżność zarówno minimów, jak i maksimów. Brak jednoznacznego kierunku.'};
  if(lows)return {...draft,status:'bullish',brokenBy:lows,reason:lows+' przebił wcześniejsze minimum; '+(lows==='BTC'?'ETH':'BTC')+' je utrzymał. Możliwa dywergencja wzrostowa, nie sygnał kupna.'};
  if(highs)return {...draft,status:'bearish',brokenBy:highs,reason:highs+' przebił wcześniejsze maksimum; '+(highs==='BTC'?'ETH':'BTC')+' go nie przebił. Możliwa dywergencja spadkowa, nie sygnał sprzedaży.'};
  return {...draft,status:'none',reason:br.brokeLow&&er.brokeLow?'Oba aktywa przebiły wcześniejsze minima – brak dywergencji minimów.':br.brokeHigh&&er.brokeHigh?'Oba aktywa przebiły wcześniejsze maksima – brak dywergencji maksimów.':'Brak jednostronnego przebicia wcześniejszego minimum lub maksimum według reguły.'};
}
export function smtAudit(rows,from,to){
  // Earliest usable recorded observation per source/end hour. Overlapping windows are not independent.
  const seen=new Map();let missingRuns=0;
  for(const s of rows){
    const p=s.data?.smt;
    if(p?.version!==1)continue;
    if(p.status==='unknown')missingRuns++;
    if(!p.asOf||p.asOf<from||p.asOf>to||p.asOf>s.observedAt)continue;
    const k=p.source+'|'+p.currency+'|'+p.asOf;
    if(!seen.has(k)||(seen.get(k).status==='unknown'&&p.status!=='unknown'))seen.set(k,p);
  }
  const counts={bullish:0,bearish:0,none:0,mixed:0,'weak-correlation':0,unknown:0};
  const events=[];
  for(const p of seen.values()){
    if(p.status in counts)counts[p.status]++;
    if(!['bullish','bearish'].includes(p.status))continue;
    const target=new Date(Date.parse(p.asOf)+4*H).toISOString(),later=seen.get(p.source+'|'+p.currency+'|'+target);
    // Compare future actual candle close if that exact observation was received. Never fill gaps.
    const outcome=later?.btc?.close>0&&later?.eth?.close>0?{btcPct:change(later.btc.close,p.btc.close),ethPct:change(later.eth.close,p.eth.close)}:null;
    events.push({asOf:p.asOf,source:p.source,currency:p.currency,status:p.status,brokenBy:p.brokenBy,correlation:p.correlation,outcome4h:outcome});
  }
  const evaluated=events.filter(e=>e.outcome4h!==null);
  return {hourlyObservations:seen.size,missingRuns,counts,outcomesAvailable:evaluated.length,events,notes:'Obserwacje z nakładających się okien (nie niezależne transakcje). Wynik po 4h to zmiana zamknięcia świecy, bez kosztów; nie prawdopodobieństwo przyszłego ruchu.'};
}
