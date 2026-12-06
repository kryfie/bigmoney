const enc=new TextEncoder();
const toHex=bytes=>[...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,'0')).join('');
export async function hash(s){return toHex(await crypto.subtle.digest('SHA-256',enc.encode(s)));}
export async function sameSecret(a,b){
  if(typeof a!=='string'||typeof b!=='string'||a.length>4096||b.length>4096)return false;
  const [x,y]=await Promise.all([hash(a),hash(b)]);let diff=0;for(let i=0;i<x.length;i++)diff|=x.charCodeAt(i)^y.charCodeAt(i);return diff===0;
}
async function sign(v,key){const k=await crypto.subtle.importKey('raw',enc.encode(key),{name:'HMAC',hash:'SHA-256'},false,['sign']);return toHex(await crypto.subtle.sign('HMAC',k,enc.encode(v)));}
export async function makeSession(key,now=Date.now()){
  const body=(now+12*3600000)+'.'+toHex(crypto.getRandomValues(new Uint8Array(16)));
  return body+'.'+await sign(body,key);
}
export async function verifySession(token,key,now=Date.now()){
  if(!token||!key||token.length>180)return false;
  const [exp,nonce,sig,extra]=token.split('.');
  if(extra!==undefined||!/^\d{13}$/.test(exp||'')||!/^([a-f0-9]{32})$/.test(nonce||'')||!/^([a-f0-9]{64})$/.test(sig||'')||Number(exp)<=now||Number(exp)>now+12*3600000)return false;
  return sameSecret(sig,await sign(exp+'.'+nonce,key));
}
export function cookie(req,name){return (req.headers.get('Cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(name+'='))?.slice(name.length+1)||'';}
export const authReady=env=>typeof env.PANEL_PASSWORD==='string'&&env.PANEL_PASSWORD.length>=12&&typeof env.SESSION_SECRET==='string'&&env.SESSION_SECRET.length>=32&&typeof env.INGEST_TOKEN==='string'&&env.INGEST_TOKEN.length>=32;
export const sessionCookie=t=>'bm_session='+t+'; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=43200';
export const clearCookie='bm_session=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0';
export function sameOrigin(req){const o=req.headers.get('Origin');return (!o||o===new URL(req.url).origin)&&req.headers.get('Sec-Fetch-Site')!=='cross-site';}
