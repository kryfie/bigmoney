import {finite} from './market-utils.mjs';
const H=3600000,stamp=x=>Date.parse(x);
const fresh=(x,at,limit)=>finite(stamp(x))&&stamp(x)<=at&&at-stamp(x)<=limit;
const share=x=>finite(x)&&x>=0&&x<=1;
const sign=x=>x>0?'positive':x<0?'negative':'neutral';
const side=(p,threshold)=>p>=threshold?'long':p<=1-threshold?'short':'neutral';

/** Descriptive corroboration, not another vote or a probability.
 * Only compare identical hourly endpoints for OI/account data.
 * Funding is normalized to 8 hours but still venue-specific.
 * Existing signal gates are deliberately unchanged pending an audit.
 */
export function compareVenues(asset,d,primary,cfg){
  const at=stamp(d.observedAt),r=d.positioning?.[asset],m=primary?.metrics||{},threshold=cfg.positioning?.crowdedAccountShare;
  const legacy=!Object.hasOwn(d,'secondary'),b=legacy?d.bybit?.[asset]:d.secondary?.[asset];
  const venue=legacy?'Bybit':b?.venue==='Gate'?'Gate':b?.venue==='Bitget'?'Bitget':null;
  const source=venue==='Gate'?'Gate '+asset+'_USDT perpetual':venue?venue+' '+asset+'USDT perpetual':null;
  const name=venue||'Gate / Bitget',key=legacy?'bybit':'secondary';
  const out={version:legacy?1:2,status:'unavailable',label:'Brak porównania z '+name,detail:'Brak aktualnych, porównywalnych danych. Reguła sygnału bez zmian.',primarySource:primary?.source??null,
    ...(legacy?{bybitSource:source}:{secondarySource:source,secondaryVenue:venue}),[key]:null,checks:[]};
  if(!finite(at)||!b||!source||b.version!==1||b.asset!==asset||b.source!==source||!fresh(b.collectedAt,at,20*60000))return out;
  const oi=b.oi,a=b.accounts,f=b.funding;
  const accountsOk=a&&fresh(a.at,at,2*H)&&share(a.longShare);
  const oiOk=oi&&fresh(oi.at,at,2*H)&&finite(oi.quantity)&&oi.quantity>0&&oi.unit===(venue==='Gate'?'contracts':asset)&&finite(oi.change4h);
  const fundingOk=f&&fresh(f.at,at,20*60000)&&[1,2,4,8].includes(f.intervalHours)&&finite(f.normalized8h);
  out[key]={collectedAt:b.collectedAt,longShare:accountsOk?a.longShare:null,accountsAt:accountsOk?a.at:null,oiChange4h:oiOk?oi.change4h:null,oiChange24h:oiOk&&finite(oi.change24h)?oi.change24h:null,oiAt:oiOk?oi.at:null,funding8h:fundingOk?f.normalized8h:null,fundingAt:fundingOk?f.at:null,...(!legacy?{fundingKind:fundingOk?f.kind:null,topLongShare:b.topPositions&&fresh(b.topPositions.at,at,2*H)&&share(b.topPositions.longShare)?b.topPositions.longShare:null,topPositionsAt:b.topPositions&&fresh(b.topPositions.at,at,2*H)&&share(b.topPositions.longShare)?b.topPositions.at:null}: {})};
  if(!accountsOk&&!oiOk&&!fundingOk)return out;
  const match=(name,p,b,ok)=>out.checks.push({name,primary:p,[key]:b,status:ok?(p===b?'agree':'differ'):'unavailable'});
  const bothAccounts=accountsOk&&share(m.longShare)&&finite(threshold)&&stamp(a.at)===stamp(r?.accounts?.at);
  const bothOi=oiOk&&finite(m.oiChange4h)&&stamp(oi.at)===stamp(r?.oi?.at);
  const bothFunding=fundingOk&&finite(m.funding8h)&&Math.abs(stamp(f.at)-stamp(r?.funding?.at))<=5*60000;
  match('Konta (strona wg progu)',bothAccounts?side(m.longShare,threshold):null,bothAccounts?side(a.longShare,threshold):null,bothAccounts);
  match('Funding (znak)',bothFunding?sign(m.funding8h):null,bothFunding?sign(f.normalized8h):null,bothFunding);
  match('OI 4h (znak)',bothOi?sign(m.oiChange4h):null,bothOi?sign(oi.change4h):null,bothOi);
  const agrees=out.checks.filter(x=>x.status==='agree').length,differs=out.checks.filter(x=>x.status==='differ').length;
  if(agrees+differs<3){out.status='partial';out.label='Częściowe porównanie: '+name;out.detail='Co najmniej jeden wskaźnik nieporównywalny czasowo lub niedostępny. Brak danych nie jest zgodnością.';}
  else if(differs===0){out.status='aligned';out.label=name+' · zgodne wskaźniki';out.detail='Zgodna strona kont wg progu, znak fundingu i kierunek OI 4h. Nie potwierdza samodzielnie pułapki ani transakcji.';}
  else if(agrees===0){out.status='divergent';out.label=name+' · odmienny od głównego źródła';out.detail='Rozbieżność wszystkich trzech wskaźników. Nie uśredniamy giełd.';}
  else{out.status='mixed';out.label=name+' · rozbieżne wskaźniki';out.detail='Część wskaźników zgodna, część rozbieżna. Nie uśredniamy giełd.';}
  return out;
}
