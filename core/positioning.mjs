import {finite,freshMarket,percent,quoted} from './market-utils.mjs';
import {pairVenue} from './smt.mjs';
const H=3600000,stamp=x=>Date.parse(x);
const p=(x,d=2)=>percent(x,d);
const share=x=>finite(x)&&x>=0&&x<=1;
const within=(ts,at,limit)=>finite(stamp(ts))&&stamp(ts)<=at&&at-stamp(ts)<=limit;
const expectedSource=asset=>'Binance '+asset+'USDT perpetual';
// Price change adjacent to a timestamped issuer publication; not attribution or sentiment.
export function officialReaction(d,market,end){
  if(d.news?.filterVersion!==1)return null;
  const items=(d.news.items||[]).filter(i=>i.status==='official'&&i.datePrecision==='timestamp'&&finite(stamp(i.date))&&stamp(i.date)<=end&&stamp(i.date)>=end-46*H).sort((a,b)=>stamp(b.date)-stamp(a.date));
  const map=new Map();
  for(const c of market?.candles||[]){if(map.has(c.time))return null;if(finite(c.time)&&finite(c.close)&&c.close>0)map.set(c.time,c.close);}
  for(const i of items){
    const t=stamp(i.date),beforeEnd=Math.floor(t/H)*H,afterEnd=Math.ceil(t/H)*H+H;
    if(afterEnd>end)continue;
    const before=map.get(beforeEnd-H),after=map.get(afterEnd-H);
    if(!finite(before)||!finite(after))continue;
    // All candles in the measurement window must be present.
    let complete=true;for(let x=beforeEnd;x<afterEnd;x+=H)if(!map.has(x))complete=false;
    if(complete)return {title:i.title,source:i.source,url:i.url,publishedAt:i.date,from: new Date(beforeEnd).toISOString(),to:new Date(afterEnd).toISOString(),changePct:(after/before-1)*100};
  }
  return null;
}
export function analyzePositioning(asset,d,cfg){
  const settings=cfg.positioning,at=stamp(d.observedAt),start=stamp(d.startedAt||d.observedAt),end=Math.floor(start/H)*H,market=asset==='BTC'?d.market:d.eth;
  const r=d.positioning?.[asset],okx=r?.source==='OKX '+asset+'-USDT-SWAP',out={version:1,asset,status:'unknown',direction:null,confirmed:false,headline:'Brak danych pozycjonowania',scenario:'Nie wnioskujemy o uwięzionej stronie rynku.',invalidation:'Aktualne, porównywalne dane są konieczne.',metrics:{},checks:[],liquidity:null,source:okx?r.source:expectedSource(asset)};
  const check=(label,pass,detail)=>out.checks.push({label,pass:pass===true,detail});
  if(!settings||!finite(at)||!finite(start)||start>at||at-start>20*60000||r?.version!==1||r.asset!==asset||(!okx&&r.source!==expectedSource(asset))||!within(r.collectedAt,at,20*60000)||!freshMarket(market,d.observedAt,cfg)||stamp(market.priceAt)>at)return out;
  // OKX uses its own spot/contract flows, not a Binance-vs-OKX comparison. Reference price and SMT remain explicitly Binance.
  const compatible=pairVenue(market)==='Binance'&&market.currency==='USDT';
  if(!compatible){out.headline='Nieporównywalne źródła spot i futures';return out;}
  const oi=r.oi,accounts=r.accounts,top=r.topPositions,f=r.funding;
  const oiOk=oi&&within(oi.at,at,2*H)&&finite(oi.quantity)&&oi.quantity>0&&finite(oi.change4h);
  const accountsOk=accounts&&within(accounts.at,at,2*H)&&share(accounts.longShare)&&(!oiOk||stamp(accounts.at)===stamp(oi.at));
  const topOk=top&&within(top.at,at,2*H)&&share(top.longShare)&&(!accountsOk||stamp(top.at)===stamp(accounts.at));
  const fundingOk=f&&within(f.at,at,20*60000)&&[1,2,4,8].includes(f.intervalHours)&&f.baselineCount>=12&&finite(f.normalized8h)&&finite(f.baselineP10)&&finite(f.baselineP90)&&f.baselineP10<=f.baselineP90;
  const flow=(x)=>x?.hours===4&&stamp(x.endAt)===end&&share(x.buyShare)?x.buyShare:null;
  const spot=okx?(r.spotFlow4h?.source==='OKX '+asset+' spot (all pairs)'?flow(r.spotFlow4h):null):(!market.flow4h?.source||market.flow4h.source.startsWith('Binance '))?flow(market.flow4h):null,futures=okx&&r.futuresFlow4h?.source!==r.source?null:flow(r.futuresFlow4h);
  const fg=within(d.sentiment?.date,at,48*H)&&finite(d.sentiment?.value)&&d.sentiment.value>=0&&d.sentiment.value<=100?d.sentiment.value:null;
  const smt=d.smt?.version===1&&stamp(d.smt.asOf)===end&&d.smt.source==='Binance'&&d.smt.currency==='USDT'&&['bullish','bearish','none','mixed'].includes(d.smt.status)?d.smt.status:null;
  out.metrics={flowSource:okx?'OKX spot (wszystkie pary aktywa) / '+r.source:'Binance spot / perpetual',funding8h:fundingOk?f.normalized8h:null,fundingP10:fundingOk?f.baselineP10:null,fundingP90:fundingOk?f.baselineP90:null,oiChange4h:oiOk?oi.change4h:null,oiChange24h:oiOk&&finite(oi.change24h)?oi.change24h:null,longShare:accountsOk?accounts.longShare:null,topLongShare:topOk?top.longShare:null,topVsAccountsPp:topOk&&accountsOk?(top.longShare-accounts.longShare)*100:null,spotBuyShare:spot,futuresBuyShare:futures,fearGreed:fg,smt,flowEndAt:new Date(end).toISOString()};
  // Historical highs/lows are observable reference points, never a claimed stop/liq map.
  const candles=market.candles||[],map=new Map();let duplicate=false;
  for(const c of candles){if(c.time>=end-24*H&&c.time<end&&finite(c.high)&&finite(c.low)&&c.high>=c.low&&c.low>0){if(map.has(c.time))duplicate=true;map.set(c.time,c);}}
  const rows=Array.from({length:24},(_,i)=>map.get(end-(24-i)*H));
  if(!duplicate&&rows.every(Boolean)){
    const low=Math.min(...rows.map(c=>c.low)),high=Math.max(...rows.map(c=>c.high));
    out.liquidity={below:low<market.price?low:null,above:high>market.price?high:null,currency:market.currency,kind:'24h-extrema',asOf:new Date(end).toISOString()};
  }
  out.newsReaction=officialReaction(d,market,end);
  check('OI w jednostkach aktywa, zmiana 4h',oiOk,oiOk?p(oi.change4h):'Brak porównania 4h');
  check('Udział kont long/short',accountsOk,accountsOk?p(accounts.longShare*100,1)+' kont long (nie udział kapitału)':'Brak danych kont');
  check('Funding z 7-dniowym tłem',fundingOk,fundingOk?p(f.normalized8h,4)+' / 8h (P10 '+p(f.baselineP10,4)+', P90 '+p(f.baselineP90,4)+')':'Brak porównywalnego fundingu');
  if(!oiOk||!accountsOk||!fundingOk){out.headline='Niepełne dane pozycjonowania';return out;}
  const long=accounts.longShare>=settings.crowdedAccountShare&&f.normalized8h>=Math.max(settings.minFunding8hPct,f.baselineP90);
  const short=accounts.longShare<=1-settings.crowdedAccountShare&&f.normalized8h<=Math.min(-settings.minFunding8hPct,f.baselineP10);
  const builds=oi.change4h>=settings.minOiGrowth4hPct;
  check('Narastająca ekspozycja OI',builds,'Zmiana 4h '+p(oi.change4h)+'; próg '+p(settings.minOiGrowth4hPct));
  if(!builds||(!long&&!short)){
    out.status=(long||short||builds)?'mixed':'neutral';out.headline=out.status==='mixed'?'Nierównowaga niepotwierdzona':'Brak wykrytej zatłoczonej strony';
    out.scenario='Nie ma zgodności kont, ekstremum fundingu i wzrostu OI. Kierunek nieokreślony; trend może trwać.';
    out.invalidation='Nowy skrajny funding, przewaga kont i wzrost OI mogą zmienić ocenę.';
    return out;
  }
  const dir=long?'down':'up',side=long?'long':'short';
  out.status=long?'long-crowded':'short-crowded';out.direction=dir;
  out.headline=long?'Ryzyko pułapki na longi':'Ryzyko pułapki na shorty';
  const aligned=finite(spot)&&finite(futures)&&(long?spot<=1-settings.flowShare&&futures>=settings.flowShare:spot>=settings.flowShare&&futures<=1-settings.flowShare);
  const smtVeto=long?smt==='bullish':smt==='bearish';
  check('Rozbieżność spot i futures',aligned,finite(spot)&&finite(futures)?'Kupujący spot '+p(spot*100,1)+' vs futures '+p(futures*100,1):'Brak zgodnych okien wolumenu');
  check('SMT nie przeczy scenariuszowi',!smtVeto,smt?smt:'Brak porównywalnego SMT — nie jest potwierdzeniem');
  out.confirmed=aligned&&!smtVeto;
  if(okx)check('Zakres danych OKX',true,'Spot: wszystkie pary aktywa; futures: kontrakt USDT. Odrębna reguła obserwacyjna, nie jest porównywana z archiwum Binance.');
  out.scenario=long?'Wzrost OI przy przewadze kont long i wysokim fundingu zwiększa podatność na wymuszoną sprzedaż przy spadku. Jeżeli trend się utrzyma, longi mogą nadal zarabiać.':'Wzrost OI przy przewadze kont short i niskim fundingu zwiększa podatność na wymuszone odkupywanie przy wzroście. Jeżeli trend się utrzyma, shorty mogą nadal zarabiać.';
  if(okx)out.scenario+=' Źródło OKX: spot obejmuje wszystkie pary aktywa, futures pojedynczy kontrakt USDT. Hipoteza obserwacyjna inna niż reguła Binance.';
  out.invalidation='Spadek OI, normalizacja fundingu lub rozproszenie przewagi kont unieważnia założenie o narastaniu zatłoczenia. Zmiana przewagi spot/futures albo przeciwne SMT wymaga ponownej oceny.';
  if(out.liquidity){const z=dir==='down'?out.liquidity.below:out.liquidity.above;if(z!==null)out.scenario+=' Referencyjny poziom z 24h: '+quoted(z,market.currency)+' (ekstremum, nie potwierdzona mapa stopów).';}
  return out;
}
