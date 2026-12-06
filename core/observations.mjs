import {freshMarket,finite} from './market-utils.mjs';
const H=3600000, HORIZONS=[4,24,72], TOLERANCE=90*60000;
const tick=x=>Date.parse(x);
const key=(asset,m)=>[asset,m.source,m.currency].join('|');
export const carryInMs=72*H+TOLERANCE;
export function auditObservations(rows,from,to,cfg){
  const start=tick(from),end=tick(to),samples=new Map(),prices=new Map(),decisionCounts={BUY:0,SELL:0,WAIT:0};
  const ordered=[...rows].sort((a,b)=>a.observedAt.localeCompare(b.observedAt));
  for(const s of ordered){
    const time=tick(s.observedAt);
    if(!(time<=end))continue;
    for(const [asset,m] of [['BTC',s.data?.market],['ETH',s.data?.eth]]){
      if(!freshMarket(m,s.observedAt,cfg)||tick(m.priceAt)>time)continue;
      const k=key(asset,m),arr=prices.get(k)||[];
      arr.push({time:tick(m.priceAt),recordedAt:time,price:m.price});prices.set(k,arr);
    }
    const a=s.analysis;
    if(a?.version!==1)continue;
    if(time>=start&&a.decision?.action in decisionCounts)decisionCounts[a.decision.action]++;
    for(const o of a.observations||[]){
      if(!finite(o.price)||o.price<=0||!['up','down'].includes(o.direction)||!Number.isFinite(tick(o.priceAt))||tick(o.priceAt)>time||o.recordedAt!==s.observedAt)continue;
      // First emitted directional observation per UTC hour, venue, asset, rule and kind.
      const k=[key(o.asset,o),o.kind,o.ruleVersion,Math.floor(time/H)].join('|');
      if(!samples.has(k))samples.set(k,o);
    }
  }
  for(const arr of prices.values())arr.sort((a,b)=>a.time-b.time||a.recordedAt-b.recordedAt);
  const events=[],grouped=new Map();
  for(const o of samples.values()){
    const recorded=tick(o.recordedAt),base=tick(o.priceAt),inPeriod=recorded>=start&&recorded<=end,outcomes={};
    for(const h of HORIZONS){
      const target=base+h*H;
      if(!inPeriod&&(target<start||target>end))continue;
      const match=(prices.get(key(o.asset,o))||[]).find(x=>x.time>=target&&x.time<=target+TOLERANCE&&x.recordedAt>recorded&&x.recordedAt<=end);
      const change=match?(match.price/o.price-1)*100:null;
      const status=match?'measured':end<target+TOLERANCE?'pending':'missing';
      const result=match?(change===0?'flat':(o.direction==='up'?change>0:change<0)?'hit':'miss'):null;
      outcomes[h]={status,targetAt:new Date(target).toISOString(),priceAt:match?new Date(match.time).toISOString():null,recordedAt:match?new Date(match.recordedAt).toISOString():null,actualHours:match?(match.time-base)/H:null,price:match?.price??null,changePct:change,result};
      const gk=[o.kind,o.ruleVersion,o.asset,o.direction,h].join('|'),g=grouped.get(gk)||{kind:o.kind,ruleVersion:o.ruleVersion,asset:o.asset,direction:o.direction,hours:h,hit:0,miss:0,flat:0,pending:0,missing:0};
      g[result||status]++;grouped.set(gk,g);
    }
    if(Object.keys(outcomes).length)events.push({...o,carryIn:!inPeriod,outcomes});
  }
  return {version:1,decisionCounts,events,groups:[...grouped.values()].sort((a,b)=>a.kind.localeCompare(b.kind)||(a.ruleVersion??0)-(b.ruleVersion??0)||a.asset.localeCompare(b.asset)||a.direction.localeCompare(b.direction)||a.hours-b.hours),horizons:HORIZONS,toleranceMinutes:90,notes:'Pierwszy kierunkowy odczyt każdego rodzaju na godzinę UTC (niezależnie od późniejszych zmian), z faktyczną ceną w chwili obserwacji. Pomiar po 4/24/72h: pierwszy porównywalny kurs tego samego źródła i waluty w oknie +90 min. Brak danych nie jest błędem prognozy. Nakładające się obserwacje nie są niezależnymi próbami; hit/miss to tylko kierunek, nie zysk, potwierdzona kaskada likwidacji ani prawdopodobieństwo. Reguły różnych wersji są osobno grupowane. WAIT nie przypisuje kierunku. Wliczono dojrzewające obserwacje z końca poprzedniego tygodnia.'};
}
