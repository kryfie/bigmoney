import {finite,money,percent,quoted,freshMarket} from './market-utils.mjs';
import {pairVenue} from './smt.mjs';
import {analyzePositioning} from './positioning.mjs';
import {compareVenues} from './venue-comparison.mjs';
const H=3600000;
const clock=(s)=>Date.parse(s);
const signalTime=(d)=>Number.isFinite(clock(d.startedAt))?clock(d.startedAt):clock(d.observedAt);
const validCandle=c=>c&&finite(c.time)&&c.time%H===0&&[c.open,c.high,c.low,c.close].every(v=>finite(v)&&v>0)&&c.low<=Math.min(c.open,c.close)&&c.high>=Math.max(c.open,c.close);
function window(m,d,count){
  const at=signalTime(d);
  if(!Number.isFinite(at)||Math.abs(clock(d.observedAt)-at)>20*60000)return null;
  const end=Math.floor(at/H)*H,map=new Map();
  for(const c of m?.candles||[]){if(validCandle(c)&&c.time<end){if(map.has(c.time))return null;map.set(c.time,c);}}
  const out=Array.from({length:count},(_,i)=>map.get(end-(count-i)*H));
  return out.every(Boolean)?{candles:out,end}:null;
}
const range=w=>w?{low:Math.min(...w.candles.map(c=>c.low)),high:Math.max(...w.candles.map(c=>c.high))}:null;
function marketContext(m,d,cfg){
  const fresh=freshMarket(m,d.observedAt,cfg),w4=window(m,d,4),w24=window(m,d,24),old48=window(m,d,48);
  const c=w4?.candles,last=c?.at(-1),change4h=c?(last.close/c[0].open-1)*100:null,sma4=c?c.reduce((a,x)=>a+x.close,0)/4:null;
  const f=m?.flow4h,venue=pairVenue(m),flow=!!w4&&finite(f?.buyShare)&&f.buyShare>=0&&f.buyShare<=1&&clock(f.endAt)===w4.end&&(!f.source||f.source.startsWith(venue+' '))&&f.hours===4?f.buyShare:null;
  return {fresh,change4h,sma4,flow,range24:range(w24),prior24:old48?range({candles:old48.candles.slice(0,24)}):null,range4:range(w4),lastClose:last?.close??null,end:w4?.end??null};
}
function referenceRR(m,c,cfg){
  if(!c.fresh||!c.range4||!c.prior24)return null;
  const fee=cfg.feeBps/10000,slip=cfg.slippageBps/10000,entry=m.price*(1+slip),stop=Math.min(c.range4.low*.995,entry*(1-cfg.minStopPercent/100)),target=c.prior24.high;
  const loss=entry*(1+fee)-stop*(1-slip)*(1-fee),gain=target*(1-slip)*(1-fee)-entry*(1+fee);
  if(!(stop>0&&target>entry&&loss>0&&gain>0))return null;
  return {entry,stop,target,rr:gain/loss,stopPercent:(entry-stop)/entry*100};
}
// BUY / SELL / WAIT are independent research signals, not instructions tied to a holding.
export function trendSignal(d,c,cfg){
  const m=d.market,rr=referenceRR(m,c,cfg),risk=d.news?.risk;
  const common=[
    {label:'Świeży kurs BTC',pass:c.fresh},
    {label:'Cztery pełne godziny i porównywalny spot',pass:finite(c.change4h)&&finite(c.flow)}
  ];
  const buy=[...common,
    {label:'Kontrola wiadomości Bitcoin Core bez nowego ostrzeżenia',pass:d.news?.filterVersion===1&&!!risk&&['watch','no-signal'].includes(risk.status)},
    {label:'Wzrost 4h ≥ '+cfg.minFourHourChange+'% i cena nad SMA4',pass:finite(c.change4h)&&c.change4h>=cfg.minFourHourChange&&finite(c.sma4)&&m?.price>=c.sma4},
    {label:'Przewaga kupujących spot ≥ '+(cfg.minSpotBuyShare*100).toFixed(0)+'%',pass:finite(c.flow)&&c.flow>=cfg.minSpotBuyShare},
    {label:'Spadek 24h nie przekracza '+Math.abs(cfg.maxEntry24hLoss)+'%',pass:finite(m?.change24h)&&m.change24h>=cfg.maxEntry24hLoss},
    {label:'Dostępny ETF bez odpływu poniżej '+money(cfg.minEtfFlowUsd),pass:!!d.etf&&!d.etf.stale&&finite(d.etf.last?.flowUsd)&&d.etf.last.flowUsd>=cfg.minEtfFlowUsd},
    {label:'Hipotetyczne R/R ≥ '+cfg.minRR+' po kosztach, odległość stopu w limicie',pass:!!rr&&rr.rr>=cfg.minRR&&rr.stopPercent<=cfg.maxStopPercent}
  ];
  const sell=[...common,
    {label:'Spadek 4h ≤ -'+cfg.minFourHourChange+'% i cena pod SMA4',pass:finite(c.change4h)&&c.change4h<=-cfg.minFourHourChange&&finite(c.sma4)&&m?.price<c.sma4},
    {label:'Przewaga sprzedających spot ≥ '+(cfg.minSpotBuyShare*100).toFixed(0)+'%',pass:finite(c.flow)&&c.flow<=1-cfg.minSpotBuyShare}
  ];
  const action=buy.every(x=>x.pass===true)?'BUY':sell.every(x=>x.pass===true)?'SELL':'WAIT';
  const reasons=action==='BUY'?['Spełnione warunki wzrostowego scenariusza BTC. To hipoteza, nie gwarancja zysku.']:action==='SELL'?['Spadek 4h poniżej progu, cena pod SMA4 i przewaga sprzedających spot. To sygnał defensywny, nie zlecenie sprzedaży.']:!c.fresh?['Brak świeżego kursu BTC.']:['Brak pełnego zestawu warunków BUY lub SELL. WAIT oznacza brak nowego sygnału, także dla osoby z otwartą pozycją.'];
  return {action,reasons,checks:{buy,sell},reference:rr,kind:'market-signal',ruleVersion:1};
}
// V2 prioritises a pre-existing crowding hypothesis, not a directional 4h price filter.
function positioningSignal(d,c,cfg,pos){
  const rr=referenceRR(d.market,c,cfg),risk=d.news?.risk;
  const common=[
    {label:'Świeży, porównywalny kurs BTC',pass:c.fresh===true},
    {label:'Zatłoczenie poparte fundingiem, kontami i wzrostem OI',pass:!!pos.direction},
    {label:'Spot i futures rozbieżne, bez przeciwnego SMT',pass:pos.confirmed===true}
  ];
  const buy=[...common,
    {label:'Scenariusz możliwego short squeeze',pass:pos.direction==='up'},
    {label:'Kontrola wiadomości Bitcoin Core',pass:d.news?.filterVersion===1&&!!risk&&['watch','no-signal'].includes(risk.status)},
    {label:'Dostępny ETF bez nadmiernego odpływu',pass:!!d.etf&&!d.etf.stale&&finite(d.etf.last?.flowUsd)&&d.etf.last.flowUsd>=cfg.minEtfFlowUsd},
    {label:'Hipotetyczne R/R po kosztach i odległość SL',pass:!!rr&&rr.rr>=cfg.minRR&&rr.stopPercent<=cfg.maxStopPercent}
  ];
  const sell=[...common,{label:'Scenariusz możliwego long squeeze (sygnał defensywny)',pass:pos.direction==='down'}];
  const action=buy.every(x=>x.pass===true)?'BUY':sell.every(x=>x.pass===true)?'SELL':'WAIT';
  const reasons=action==='BUY'?['Możliwy short squeeze: zatłoczenie i rozbieżność spot/futures, dodatkowe warunki ryzyka spełnione. Hipoteza, nie gwarancja.']:action==='SELL'?['Możliwy long squeeze: zatłoczenie i rozbieżność spot/futures. Sygnał defensywny, nie polecenie shortowania.']:[pos.direction?(pos.headline+'. '+(pos.confirmed?'Brak pozostałych warunków decyzji.':'Czekamy na rozbieżność wolumenu i brak przeciwnego SMT.')):pos.headline+'. Nie wyznaczamy kierunku bez dowodów.'];
  return {action,reasons,checks:{buy,sell},reference:rr,kind:'market-signal',ruleVersion:pos.source?.startsWith('OKX ')?3:2};
}
function describeETF(etf){
  if(!finite(etf?.last?.flowUsd))return 'Brak odczytu ETF. ';
  const last=etf.last;
  const amount=x=>Math.abs(x)>=1e6?new Intl.NumberFormat('pl-PL',{maximumFractionDigits:2,signDisplay:'exceptZero'}).format(x/1e6)+' mln USD':money(x);
  const label='ETF BTC: '+amount(last.flowUsd)+' ('+last.date+', '+etf.source+'). ';
  if(etf.provisional||last.provisional){
    const confirmed=(etf.rows||[]).filter(x=>!x.provisional&&finite(x.flowUsd)&&x.date<last.date).sort((a,b)=>a.date.localeCompare(b.date)).at(-1);
    return label+'Wstępny wynik — niepełne dane funduszy, nieuwzględniany w sygnale. '+(confirmed?'Ostatnia pełna sesja: '+amount(confirmed.flowUsd)+' ('+confirmed.date+'). ':'');
  }
  return label+(etf.stale?'Odczyt nieaktualny — nieuwzględniany w sygnale. ':'');
}
export function analyzeMarket(d,cfg){
  const c=marketContext(d.market,d,cfg),ec=marketContext(d.eth,d,cfg),trend=trendSignal(d,c,cfg),positioning={BTC:analyzePositioning('BTC',d,cfg),ETH:analyzePositioning('ETH',d,cfg)},decision=cfg.positioning?positioningSignal(d,c,cfg,positioning.BTC):trend;
  for(const asset of ['BTC','ETH'])positioning[asset].comparison=compareVenues(asset,d,positioning[asset],cfg);
  const m=d.market,e=d.eth,etf=d.etf,news=d.news,risk=news?.risk,der=d.derivatives?.aggregate||d.derivatives?.venue;
  const contextStatus=!c.fresh||!finite(c.change4h)?'unknown':c.change4h>=cfg.minFourHourChange?'positive':c.change4h<=-cfg.minFourHourChange?'negative':'neutral';
  const move=c.fresh&&finite(c.change4h)?'BTC 4h: '+percent(c.change4h)+', 24h: '+percent(m.change24h)+'.':'Brak pełnych świeżych danych BTC.';
  const eth=ec.fresh?' ETH 4h: '+percent(ec.change4h)+', 24h: '+percent(e.change24h)+'.':' Brak świeżego ETH.';
  const flows=describeETF(etf)+(finite(c.flow)?'Agresywni kupujący BTC spot: '+percent(c.flow*100,1,false)+'. ':'Brak porównywalnego spot. ')+(finite(ec.flow)?'ETH spot: '+percent(ec.flow*100,1,false)+'. ':'')+(finite(der?.fundingPct)?'Funding BTC: '+percent(der.fundingPct,5)+'. ':'')+'ETF i wolumen jednej giełdy nie mierzą przepływu całego rynku.';
  const r=c.range24;
  const scenarios=c.fresh&&r?[
    {label:'Bazowy · zakres',condition:'Kolejne zamknięcia 1h w zakresie '+quoted(r.low,m.currency)+' – '+quoted(r.high,m.currency)+'.'},
    {label:'Wzrostowy',condition:'Zamknięcie 1h powyżej '+quoted(r.high,m.currency)+' i potwierdzenie przewagą kupujących spot.'},
    {label:'Spadkowy',condition:'Zamknięcie 1h poniżej '+quoted(r.low,m.currency)+' i potwierdzenie przewagą sprzedających spot.'}
  ]:[{label:'Brak danych',condition:'Najpierw świeża cena i 24 kolejne zamknięte świece.'}];
  const pos=positioning.BTC;
  const questions=[
    {title:cfg.positioning?'Jak ustawiona jest „ulica”?':'W jakiej kondycji jest rynek?',status:cfg.positioning?(pos.status==='unknown'?'unknown':'neutral'):contextStatus,body:(cfg.positioning?pos.headline+'. '+pos.scenario+' '+pos.comparison.label+'. ':'')+move+eth+(finite(d.sentiment?.value)?' Fear & Greed '+d.sentiment.value+'/100.':'')},
    {title:'Gdzie przepływa kapitał?',status:!etf||etf.stale?'unknown':etf.last?.flowUsd>0?'positive':etf.last?.flowUsd<0?'negative':'neutral',body:flows},
    {title:'Jakie informacje są wiarygodne?',status:risk?.status==='review'?'negative':risk?.status==='watch'?'neutral':'unknown',body:news?.filterVersion===1?news.available+'/'+news.total+' źródeł dostępnych. '+(risk?.reason||'Brak statusu.')+' Relacje medialne nie są dowodem.':'Brak zweryfikowanego odczytu wiadomości.'},
    {title:'Jakie są możliwe scenariusze?',status:'neutral',body:(cfg.positioning?pos.scenario+' ':'')+scenarios.map(x=>x.label+': '+x.condition).join(' ')},
    {title:'Co zmieni naszą ocenę?',status:'neutral',body:(cfg.positioning?pos.invalidation+' ':'')+'Nowe zamknięcie godziny poza zakresem, zmiana kierunku spot/ETF, nowy komunikat bezpieczeństwa albo utrata świeżości danych. Sygnał aktualizujemy przy następnym odczycie; nie przypisujemy scenariuszom procentów.'}
  ];
  const observations=[];
  const log=(kind,asset,dir,market,detail,ruleVersion=1)=>{
    if(!['up','down'].includes(dir)||!freshMarket(market,d.observedAt,cfg)||clock(market.priceAt)>clock(d.observedAt))return;
    observations.push({kind,asset,direction:dir,source:market.source,currency:market.currency,price:market.price,priceAt:new Date(market.priceAt).toISOString(),recordedAt:d.observedAt,detail,ruleVersion});
  };
  if(decision.action!=='WAIT')log('market-signal','BTC',decision.action==='BUY'?'up':'down',m,decision.reasons[0],decision.ruleVersion);
  if(cfg.positioning){
    if(trend.action!=='WAIT')log('trend-benchmark','BTC',trend.action==='BUY'?'up':'down',m,trend.reasons[0]);
    for(const [asset,market] of [['BTC',m],['ETH',e]]){const pos=positioning[asset];if(pos.direction){log('positioning-risk',asset,pos.direction,market,pos.headline+' — '+pos.scenario,pos.source?.startsWith('OKX ')?2:1);if(pos.confirmed)log('positioning-confirmed',asset,pos.direction,market,pos.headline+' — rozbieżność spot/futures',pos.source?.startsWith('OKX ')?2:1);}}
  }
  for(const [asset,market,x] of [['BTC',m,c],['ETH',e,ec]]){
    if(finite(x.change4h)&&Math.abs(x.change4h)>=cfg.minFourHourChange)log('momentum-4h',asset,x.change4h>0?'up':'down',market,'Kontynuacja kierunku czterech zamkniętych godzin (hipoteza).');
    if(finite(x.flow)&&(x.flow>=cfg.minSpotBuyShare||x.flow<=1-cfg.minSpotBuyShare))log('spot-imbalance',asset,x.flow>=cfg.minSpotBuyShare?'up':'down',market,'Kierunek przewagi agresywnego spot (hipoteza).');
  }
  if(d.smt?.version===1&&['bullish','bearish'].includes(d.smt.status)&&c.end!==null&&ec.end===c.end&&clock(d.smt.asOf)===c.end&&pairVenue(m)===d.smt.source&&pairVenue(e)===d.smt.source&&m.currency===e.currency&&m.currency===d.smt.currency){
    const dir=d.smt.status==='bullish'?'up':'down';log('smt','BTC',dir,m,d.smt.reason);log('smt','ETH',dir,e,d.smt.reason);
  }
  return {version:1,decision,trendBenchmark:cfg.positioning?trend:null,positioning:cfg.positioning?positioning:null,questions,scenarios,observations};
}
