export const finite=x=>typeof x==='number'&&Number.isFinite(x);
export const pct=(a,b)=>finite(a)&&finite(b)&&b>0?(a/b-1)*100:null;
export const money=x=>finite(x)?new Intl.NumberFormat('pl-PL',{maximumFractionDigits:2}).format(x)+' USD':'brak danych';
export const percent=(x,digits=2,sign=true)=>finite(x)?new Intl.NumberFormat('pl-PL',{maximumFractionDigits:digits,signDisplay:sign?'exceptZero':'auto'}).format(x)+'%':'brak danych';
export const quoted=(x,currency='USD')=>finite(x)?new Intl.NumberFormat('pl-PL',{maximumFractionDigits:2}).format(x)+' '+currency:'brak danych';
export function freshMarket(m,at,cfg){return finite(m?.price)&&m.price>0&&Number.isFinite(Date.parse(m.priceAt))&&Math.abs(Date.parse(at)-Date.parse(m.priceAt))<=cfg.stalePriceMinutes*60000;}
