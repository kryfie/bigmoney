import {smtAudit} from './smt.mjs';
import {auditObservations} from './observations.mjs';
import {finite,pct,money,percent,freshMarket,quoted} from './market-utils.mjs';
export function localParts(at,tz='Europe/Warsaw'){
  const p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23',weekday:'short'}).formatToParts(new Date(at)).map(x=>[x.type,x.value]));
  return {date:p.year+'-'+p.month+'-'+p.day,minute:Number(p.hour)*60+Number(p.minute),day:p.weekday};
}
export function dueSlots(at,tz='Europe/Warsaw'){
  const x=localParts(at,tz),slots=[];
  if(x.minute>=420&&x.minute<570)slots.push({id:x.date+'-morning',kind:'morning',label:'Raport poranny'});
  if(!['Sat','Sun'].includes(x.day)&&x.minute>=930&&x.minute<1080)slots.push({id:x.date+'-afternoon',kind:'afternoon',label:'Aktualizacja popołudniowa'});
  if(x.minute>=1260) {
    slots.push({id:x.date+'-evening',kind:'evening',label:'Raport wieczorny'});
    if(x.day==='Sun')slots.push({id:x.date+'-weekly',kind:'weekly',label:'Podsumowanie tygodnia'});
  }
  return slots;
}
export function alertCandidates(data,previous,cfg,decision,positioning=null){
  const out=[],at=data.observedAt,m=freshMarket(data.market,at,cfg)?data.market:null,last=previous?.data?.market,d=data.derivatives?.aggregate;
  const add=(key,title,detail,level='warning')=>out.push({key,title,detail,level,at});
  for(const asset of ['BTC','ETH']){const pos=positioning?.[asset],prior=previous?.analysis?.positioning?.[asset];if(pos?.direction&&pos.status!==prior?.status)add('positioning-'+asset+'-'+pos.direction,asset+' · '+pos.headline,pos.scenario);}
  if(finite(m?.change4h)&&Math.abs(m.change4h)>=cfg.alertMove4hPercent)add('move4h-'+(m.change4h>0?'up':'down'),'Silny ruch BTC (4 zamknięte godziny)',percent(m.change4h));
  if(finite(d?.liquidations1h)&&d.liquidations1h>=cfg.alertLiquidation1hUsd)add('liq1h','Masowe likwidacje 1h',money(d.liquidations1h),'critical');
  if(finite(d?.liquidations4h)&&d.liquidations4h>=cfg.alertLiquidation4hUsd)add('liq4h','Masowe likwidacje 4h',money(d.liquidations4h),'critical');
  if(last?.source===m?.source&&finite(m?.price)&&finite(last?.price)){
    if(finite(last.previous24hLow)&&last.price>=last.previous24hLow&&m.price<last.previous24hLow)add('break-low','Przebicie poprzedniego minimum 24h',quoted(last.previous24hLow,last.currency),'critical');
    if(finite(last.previous24hHigh)&&last.price<=last.previous24hHigh&&m.price>last.previous24hHigh)add('break-high','Przebicie poprzedniego maksimum 24h',quoted(last.previous24hHigh,last.currency));
  }
  if(m&&decision?.kind==='market-signal'&&['BUY','SELL'].includes(decision.action)&&decision.action!==previous?.analysis?.decision?.action)
    add('market-signal-'+decision.action,'Nowy sygnał BTC: '+decision.action,decision.reasons[0],'info');
  if(!m)add('missing-price','Brak kursu BTC','Nie można wiarygodnie ocenić rynku. Sprawdź źródła.','critical');
  // Unverified headlines never create alerts or trades.
  const risk=data.news?.risk,priorRisk=previous?.data?.news?.risk;
  if(risk?.status==='review'&&data.news?.filterVersion===1){
    const link=risk.evidence?.find(x=>x.source==='Bitcoin Core')?.url;
    if(link)add('core-review-'+link.slice(0,180),'Bitcoin Core: komunikat do oceny',risk.reason+' '+link,'warning');
  }else if(risk?.status==='unknown'&&priorRisk?.status!=='unknown')add('core-unavailable','Brak weryfikacji Bitcoin Core',risk.reason,'warning');
  return out;
}
export function compareRows(current,previous){
  if(!previous)return null;
  const m=current.data?.market,p=previous.data?.market;
  return {since:previous.observedAt,priceChange:m?.source===p?.source?pct(m?.price,p?.price):null,decisionBefore:previous.analysis?.decision?.action??null,decisionNow:current.analysis?.decision?.action??null};
}
export function summarizeWeek(rows,alerts,reports,from,to,cfg,carry=[]){
  const valid=rows.filter(s=>finite(s.data?.market?.price)),first=valid[0],last=valid.at(-1),prices=valid.map(s=>s.data.market.price);
  const etf=new Map, sources=new Map;
  for(const s of rows){
    for(const x of s.data?.etf?.rows||[])if(x.date>=from.slice(0,10)&&x.date<=to.slice(0,10))etf.set(x.date,x.flowUsd);
    for(const x of s.data?.diagnostics||[]){const d=sources.get(x.name)||{name:x.name,url:x.url,ok:0,error:0,optional:0};if(x.status in d)d[x.status]++;sources.set(x.name,d);}
  }
  const filtered=rows.filter(s=>s.data?.news?.filterVersion===1),newsItems=new Map(),riskStatuses={review:0,watch:0,'no-signal':0,unknown:0};
  for(const s of filtered){
    const news=s.data.news;
    for(const i of news.items||[])newsItems.set(i.url,i);
    if(news.risk?.status in riskStatuses)riskStatuses[news.risk.status]++;
  }
  const newsAudit={filteredObservations:filtered.length,riskStatuses,
    uniqueCounts:Object.fromEntries(['official','analysis','unverified'].map(k=>[k,[...newsItems.values()].filter(i=>i.status===k).length])),
    latestRisk:filtered.at(-1)?.data.news.risk??null,
    evidence:[...newsItems.values()].filter(i=>i.security&&i.status!=='unverified').map(({source,title,url,date,status})=>({source,title,url,date,status}))};
  const signalAudit=auditObservations([...carry,...rows],from,to,cfg);
  const venueComparison=Object.fromEntries(['BTC','ETH'].map(asset=>{
    const counts={aligned:0,mixed:0,divergent:0,partial:0,unavailable:0,legacy:0};
    const sources={};
    for(const s of rows){
      const c=s.analysis?.positioning?.[asset]?.comparison,status=Object.hasOwn(counts,c?.status)?c.status:'legacy';
      counts[status]++;
      const venue=['Gate','Bitget'].includes(c?.secondaryVenue)?c.secondaryVenue:c?.bybitSource?'Bybit':'Brak źródła';
      sources[venue]??={aligned:0,mixed:0,divergent:0,partial:0,unavailable:0,legacy:0};
      sources[venue][status]++;
    }
    return [asset,{...counts,bySource:sources}];
  }));
  return {from,to,observations:rows.length,validPrices:valid.length,firstObservation:rows[0]?.observedAt||null,lastObservation:rows.at(-1)?.observedAt||null,
    priceChange:first?.data?.market?.source===last?.data?.market?.source?pct(last?.data?.market?.price,first?.data?.market?.price):null,observedLow:prices.length?Math.min(...prices):null,observedHigh:prices.length?Math.max(...prices):null,
    etfSessions:[...etf].map(([date,flowUsd])=>({date,flowUsd})).sort((a,b)=>a.date.localeCompare(b.date)),etfNet:etf.size?[...etf.values()].reduce((a,b)=>a+b,0):null,
    historyComparison:rows.at(-1)?.analysis?.historyComparison??null,venueComparison,signalAudit,legacySnapshots:rows.filter(s=>!!s.paper).length,alertsCount:alerts.length,reportsCount:reports.length,sourceHealth:[...sources.values()],newsAudit,smtAudit:smtAudit(rows,from,to),config:cfg,
    notes:['To analiza sygnałów, nie portfel ani handel. Brak skalibrowanego modelu.','Min/max tylko z odczytów, nie pełne zakresy intraday.','Odczyty różnych giełd i USDT/USD nie są identyczne; zmiana kursu tylko dla tego samego źródła na końcach okresu.','Nie ma ciągłego monitoringu; GitHub Actions może opóźniać wykonania.','Nie ma kalibrowanego modelu prawdopodobieństwa: reguły i obserwowane wyniki nie są prognozą.']};
}
