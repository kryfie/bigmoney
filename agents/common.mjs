export const n = x => x === null || x === undefined || x === '' || !Number.isFinite(Number(x)) ? null : Number(x);
export const sum = xs => xs.reduce((a,b)=>a+b,0);
export const pct = (a,b) => Number.isFinite(a)&&Number.isFinite(b)&&b>0 ? (a/b-1)*100 : null;
export const iso = t => new Date(t).toISOString();
export const safeError = e => String(e?.message || e).replace(/https?:\/\/[^\s]+/g,'[URL]').slice(0,200);
export async function fetchData(url, {type='json', headers={}, timeout=14000, redirect='follow'}={}) {
  const response=await fetch(url,{headers:{'Accept':type==='json'?'application/json':'text/html, application/xml, text/xml, */*','User-Agent':'BigMoneyBTC/1.1 (personal research; read-only)',...headers},signal:AbortSignal.timeout(timeout),redirect});
  if(!response.ok) throw new Error('HTTP '+response.status);
  const x = type==='json'?await response.json():await response.text();
  return x;
}
export async function attempt(name,url,fn,diagnostics) {
  const start=Date.now();
  try {const data=await fn();if(data===null||data===undefined)throw new Error('Pusta odpowiedź');diagnostics.push({name,url,status:'ok',ms:Date.now()-start,at:iso(Date.now())});return data;}
  catch(e){diagnostics.push({name,url,status:'error',error:safeError(e),ms:Date.now()-start,at:iso(Date.now())});return null;}
}
export function htmlText(s){return String(s??'').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1').replace(/<[^>]*>/g,' ').replace(/&nbsp;|&#160;/g,' ').replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#39;|&apos;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/\s+/g,' ').trim();}
