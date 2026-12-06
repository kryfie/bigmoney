import {finite} from './market-utils.mjs';
const DAY=86400000;
const keys=['down','up','none','ambiguous'];
const cohortKeys=['long','short'].flatMap(s=>['all','crash','normal','rally'].map(r=>s+':'+r));
const int=x=>Number.isSafeInteger(x)&&x>=0;
const day=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)?Date.parse(s+'T00:00:00Z'):NaN;
const validCounts=(x,n)=>x&&keys.every(k=>int(x[k]))&&keys.reduce((s,k)=>s+x[k],0)===n;
function validStats(x){return x&&int(x.episodes)&&validCounts(x.first4,x.episodes)&&validCounts(x.first24,x.episodes)&&int(x.deep24)&&x.deep24<=x.episodes;}
export function validHistoryModel(model,now=Date.now()){
  const m=model?.method,from=day(model?.from),to=day(model?.toExclusive),created=Date.parse(model?.createdAt);
  return model?.schema===1&&model.kind==='btc-archive-cohorts'&&model.source==='Binance Data Vision / BTCUSDT spot + USD-M metrics'
    &&finite(from)&&finite(to)&&finite(created)&&to<=created&&created<=now+120000&&now-created<=DAY&&now-to<=14*DAY
    &&int(model.days)&&model.days===(to-from)/DAY&&model.days>=365*3&&int(model.hoursConsidered)&&model.hoursConsidered>0&&int(model.hoursMatched)&&model.hoursMatched<=model.hoursConsidered&&model.hoursConsidered<=model.days*24
    &&finite(model.coverage)&&model.coverage>=.85&&model.coverage<=1&&Math.abs(model.coverage-model.hoursMatched/model.hoursConsidered)<1e-8
    &&m?.oiGrowth4hPct===1.5&&m.accountShare===.60&&m.spotShare===.51&&m.barrierPct===3.5&&m.deepPct===6.3&&m.regimePct===10&&m.minEpisodes===50&&m.minYears===3&&m.metricsDelayMinutes===10&&m.fundingIncluded===false
    &&cohortKeys.every(k=>{const x=model.cohorts?.[k];return validStats(x)&&x.episodes<=model.days&&validStats(x.recent365)&&x.recent365.episodes<=Math.min(366,x.episodes)&&x.byYear&&Object.keys(x.byYear).every(y=>/^20\d\d$/.test(y)&&validStats(x.byYear[y]))&&Object.values(x.byYear).reduce((n,v)=>n+v.episodes,0)===x.episodes;});
}
export function historyComparison(model,d,analysis,cfg){
  const at=Date.parse(d?.observedAt),m=d?.market,p=analysis?.positioning?.BTC?.metrics,settings=cfg?.positioning;
  const out={version:1,status:'missing',reason:'Brak gotowego modelu historycznego. Uruchom workflow „Big Money — historia wieloletnia”.',side:null,regime:null,levels:null};
  if(!model)return out;
  const latest=day(model.toExclusive);
  out.archive={from:model.from,toExclusive:model.toExclusive,createdAt:model.createdAt,days:model.days,hoursMatched:model.hoursMatched,coverage:model.coverage,source:model.source};
  if(!finite(at)||latest>at||Date.parse(model.createdAt)>at||at-latest>14*DAY){out.status='stale';out.reason='Archiwum niedostępne w chwili odczytu albo starsze niż 14 dni.';return out;}
  if(settings?.crowdedAccountShare!==model.method.accountShare||settings?.minOiGrowth4hPct!==model.method.oiGrowth4hPct||settings?.flowShare!==model.method.spotShare){out.status='incompatible';out.reason='Progi bieżących agentów różnią się od danych archiwalnych; nie porównujemy ich.';return out;}
  if(d?.positioning?.BTC?.source?.startsWith('OKX ')||analysis?.positioning?.BTC?.source?.startsWith('OKX ')){out.status='incompatible';out.reason='Aktualne dane OKX nie są bezpośrednio porównywalne z archiwum Binance. Nie podajemy częstotliwości.';return out;}
  if(!m||m.currency!=='USDT'||!m.source?.startsWith('Binance ')||!finite(m.price)||m.price<=0||!finite(m.change24h)||!finite(p?.oiChange4h)||!finite(p?.longShare)||!finite(p?.spotBuyShare)){out.status='unknown';out.reason='Brak porównywalnych bieżących danych pozycjonowania.';return out;}
  const side=p.longShare>=.60&&p.oiChange4h>=1.5&&p.spotBuyShare<=.49?'long':p.longShare<=.40&&p.oiChange4h>=1.5&&p.spotBuyShare>=.51?'short':null;
  if(!side){out.status='no-match';out.reason='Brak zgodności bieżących danych z definicją analogicznego pozycjonowania. Nie przypisujemy częstotliwości.';return out;}
  const regime=m.change24h<=-10?'crash':m.change24h>=10?'rally':'normal',c=model.cohorts[side+':'+regime],broad=model.cohorts[side+':all'];
  const n=c.episodes,years=Object.values(c.byYear).filter(x=>x.episodes>0).length;
  const robust=n>=50&&years>=3&&c.recent365.episodes>=10&&model.coverage>=.90;
  out.status=robust?'descriptive':'small-sample';out.side=side;out.regime=regime;out.levels={price:m.price,down:m.price*.965,up:m.price*1.035,deep:m.price*.937,currency:'USDT'};
  out.sample={...c,years,broadEpisodes:broad.episodes};
  out.reason=robust?'Częstotliwość historyczna, nie prognoza dla dzisiejszego rynku.':'Za mało porównywalnych epizodów z różnych lat lub niepełne dane. Pokazujemy liczebności bez procentów.';
  out.method='OI ≥ +1,5% w 4h; konta ≥60% po jednej stronie, a spot po przeciwnej ≥51%. Te same warunki i reżim ruchu 24h; niepokrywające się 24h. Funding jest kontekstem, nie częścią analogii archiwalnej.';
  return out;
}
