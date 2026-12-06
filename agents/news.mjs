import {attempt,fetchData,htmlText,iso} from './common.mjs';

// Each entry describes who actually published the item, not whether every claim is true.
export const NEWS_FEEDS=[
  {id:'core',name:'Bitcoin Core',kind:'primary',security:true,url:'https://bitcoincore.org/en/announcements.xml',hosts:['bitcoincore.org']},
  {id:'nsa',name:'NSA',kind:'primary',security:true,format:'nsa-page',url:'https://www.nsa.gov/Press-Room/Press-Releases-Statements/',hosts:['www.nsa.gov','nsa.gov']},
  {id:'fed',name:'Federal Reserve',kind:'primary',url:'https://www.federalreserve.gov/feeds/press_monetary.xml',hosts:['www.federalreserve.gov','federalreserve.gov']},
  {id:'sec',name:'SEC',kind:'primary',url:'https://www.sec.gov/news/pressreleases.rss',hosts:['www.sec.gov','sec.gov']},
  {id:'optech',name:'Bitcoin Optech',kind:'analysis',security:true,url:'https://bitcoinops.org/feed.xml',hosts:['bitcoinops.org']},
  {id:'coindesk',name:'CoinDesk',kind:'media',url:'https://www.coindesk.com/arc/outboundfeeds/rss/',hosts:['www.coindesk.com','coindesk.com']}
];
const allowedUrl=(raw,feed)=>{
  try{
    const u=new URL(raw,feed.url);
    if(u.protocol!=='https:'||u.username||u.password||u.port||!feed.hosts.includes(u.hostname))return null;
    u.hash='';u.search='';return u.href;
  }catch{return null;}
};
const field=(s,tag)=>s.match(new RegExp('<'+tag+'(?:\\s[^>]*)?>([\\s\\S]*?)<\\/'+tag+'>','i'))?.[1]||'';
const attrs=s=>Object.fromEntries([...s.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(m=>[m[1],m[2]??m[3]]));
function articleLinks(s){
  const decoded=s.replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&lt;/g,'<').replace(/&gt;/g,'>');
  return [...new Set([...decoded.matchAll(/href\s*=\s*["'](https:\/\/[^"'<>\s]+)["']/gi)].map(m=>m[1]))].slice(0,40);
}
export function parseNewsFeed(xml,feed){
  if(!/<(?:rss|feed|rdf:RDF)\b/i.test(xml))throw new Error('Nie rozpoznano RSS/Atom');
  const blocks=[...xml.matchAll(/<(item|entry)\b[^>]*>([\s\S]*?)<\/\1>/gi)].slice(0,40);
  if(!blocks.length)throw new Error('Brak wpisów RSS/Atom');
  const rows=[];let invalid=0;
  for(const [,type,s] of blocks){
    const title=htmlText(field(s,'title')).slice(0,250);
    let link=htmlText(field(s,'link'));
    if(type==='entry'){
      const links=[...s.matchAll(/<link\b([^>]*)\/?\s*>/gi)].map(m=>attrs(m[1]));
      link=links.find(a=>a.href&&(!a.rel||a.rel==='alternate'))?.href||link;
    }
    const url=link?allowedUrl(link.replace(/&amp;/g,'&'),feed):null;
    const published=htmlText(field(s,'pubDate')||field(s,'published')||field(s,'dc:date'));
    const rawDate=published||htmlText(field(s,'updated')),time=Date.parse(rawDate);
    const datePrecision=published&&/\d{1,2}:\d{2}/.test(published)&&/(?:Z|GMT|UTC|[+-]\d{2}:?\d{2})$/i.test(published.trim())?'timestamp':'day';
    const summary=field(s,'description')||field(s,'summary')||field(s,'content')||field(s,'content:encoded');
    if(!title||!url||!Number.isFinite(time)){invalid++;continue;}
    rows.push({source:feed.name,sourceId:feed.id,kind:feed.kind,title,url,date:iso(time),datePrecision,excerpt:htmlText(htmlText(summary)).slice(0,800),links:articleLinks(summary)});
  }
  if(!rows.length)throw new Error('Żaden wpis nie ma poprawnej daty i adresu w domenie wydawcy');
  return {rows,invalid};
}
// NSA lists press releases with calendar dates (no publication hour). Keep the original day precision.
export function parseNsaPage(html,feed=NEWS_FEEDS.find(f=>f.id==='nsa')){
  const start=html.search(/class=["']alist newsrelease["']/i);
  if(start<0)throw new Error('Zmieniony format listy komunikatów NSA');
  const blocks=[...html.slice(start).matchAll(/<span\b[^>]*class=["']date["'][^>]*>([\s\S]*?)<\/span>\s*<\/div>\s*<div\b[^>]*class=["']title["'][^>]*>\s*<a\b([^>]*)>([\s\S]*?)<\/a>/gi)].slice(0,20);
  if(!blocks.length)throw new Error('Brak komunikatów NSA w oczekiwanym formacie');
  const rows=[];let invalid=0;
  for(const [,d,a,t] of blocks){
    const stamp=Date.parse(htmlText(d).replace(/\./g,'')+' UTC'),url=allowedUrl(attrs(a).href||'',feed),title=htmlText(t).slice(0,250);
    if(!Number.isFinite(stamp)||!url||!new URL(url).pathname.toLowerCase().includes('/press-release-view/article/')||!title){invalid++;continue;}
    rows.push({source:feed.name,sourceId:feed.id,kind:feed.kind,title,url,date:iso(stamp),datePrecision:'day',excerpt:'',links:[]});
  }
  if(!rows.length)throw new Error('Brak poprawnych komunikatów NSA');
  return {rows,invalid};
}
const cryptoPattern=/\b(?:quantum|cryptograph\w*|cryptanalysis|encryption|signature forgery)\b/i;
const securityPattern=/\b(?:quantum|post-quantum|cryptograph\w*|vulnerabilit\w*|cve-\d+|security advis\w*|security disclosure|consensus bug|consensus failure|chain split|51% attack|signature forgery|signature scheme|private keys? exposed|remote crash|denial.of.service|exploit\w*)\b/i;
const interestPattern=/\b(?:bitcoin|btc|crypto\w*|digital assets?|stablecoins?|etfs?|interest rates?|monetary policy|federal funds|fomc|inflation)\b/i;
const speculative=/\b(?:rumou?rs?|unconfirmed|allegedly|reportedly|speculation|predict\w*|price target|could|might|may|guarantee\w*|insiders?|sources say|breaking|shocking)\b|\?/i;
export function classifyNews(results,now=Date.now()){
  const feeds=NEWS_FEEDS.map(feed=>({id:feed.id,name:feed.name,kind:feed.kind,available:!!results[feed.id],url:feed.url,invalid:results[feed.id]?.invalid||0}));
  const discarded={invalid:feeds.reduce((a,f)=>a+f.invalid,0),stale:0,duplicate:0,irrelevant:0,future:0};
  const items=[],seen=new Set;
  for(const f of NEWS_FEEDS){
    for(const item of results[f.id]?.rows||[]){
      const age=now-Date.parse(item.date);
      if(!Number.isFinite(age)||age<0){discarded.future++;continue;}
      if(age>7*86400000){discarded.stale++;continue;}
      if(seen.has(item.url)){discarded.duplicate++;continue;}seen.add(item.url);
      const content=item.title+' '+item.excerpt;
      const security=f.id==='nsa'?cryptoPattern.test(content):(f.security||interestPattern.test(content))&&securityPattern.test(content);
      if(f.id==='nsa'&&!security){discarded.irrelevant++;continue;}
      if(!f.security&&!interestPattern.test(content)){discarded.irrelevant++;continue;}
      const status=f.kind==='primary'?'official':f.kind==='analysis'?'analysis':'unverified';
      items.push({...item,status,security,possibleSpeculation:f.kind!=='primary'&&speculative.test(item.title)});
    }
  }
  // An exact link back to a retrieved official item is useful context, not verification of the media headline.
  const official=new Map(items.filter(i=>i.status==='official').map(i=>[i.url,i]));
  for(const item of items){
    if(item.status==='official')continue;
    item.evidence=[];
    for(const link of item.links){
      for(const f of NEWS_FEEDS.filter(f=>f.kind==='primary')){
        const u=allowedUrl(link,f);
        if(u&&official.has(u)&&!item.evidence.some(x=>x.url===u)){
          const o=official.get(u);item.evidence.push({source:o.source,title:o.title,url:o.url,date:o.date});
        }
      }
    }
  }
  const rank={official:0,analysis:1,unverified:2};
  items.sort((a,b)=>rank[a.status]-rank[b.status]||b.date.localeCompare(a.date));
  // Limit each class separately so that media cannot crowd out official publications.
  const selected=Object.keys(rank).flatMap(status=>items.filter(i=>i.status===status).slice(0,12));
  const counts=Object.fromEntries(Object.keys(rank).map(status=>[status,items.filter(i=>i.status===status).length]));
  const core=feeds.find(f=>f.id==='core'),optech=feeds.find(f=>f.id==='optech');
  const recentOfficial=items.filter(i=>i.sourceId==='core'&&i.security&&now-Date.parse(i.date)<=48*3600000);
  const recentTechnical=items.filter(i=>i.security&&(['optech','nsa'].includes(i.sourceId)||(i.sourceId==='core'&&!recentOfficial.includes(i))));
  const risk={
    status:recentOfficial.length?'review':!core.available?'unknown':recentTechnical.length?'watch':'no-signal',
    reason:recentOfficial.length?'Nowy komunikat Bitcoin Core dotyczy bezpieczeństwa (ostatnie 48 h). Wymaga oceny treści; nie oznacza aktywnego ataku.':!core.available?'Nie można sprawdzić komunikatów Bitcoin Core.':(recentTechnical.length?'W ostatnich 7 dniach pojawiła się publikacja o kryptografii lub bezpieczeństwie (Core, NSA lub Optech). Wymaga interpretacji; nie jest dowodem awarii BTC.':!optech.available?'Nie wykryto świeżego komunikatu Bitcoin Core; brak dodatkowego źródła technicznego.':'Nie wykryto nowego komunikatu bezpieczeństwa Bitcoin Core w ostatnich 48 h. To nie jest gwarancja bezpieczeństwa.'),
    evidence:[...recentOfficial,...recentTechnical].slice(0,6).map(({source,title,url,date,status,datePrecision})=>({source,title,url,date,status,datePrecision}))
  };
  return {filterVersion:1,items:selected,counts,discarded,feeds,available:feeds.filter(f=>f.available).length,total:feeds.length,risk};
}
export async function newsAgent(diagnostics,now=Date.now(),fetcher=fetchData){
  const pairs=await Promise.all(NEWS_FEEDS.map(async f=>[f.id,await attempt(f.name+(f.format==='nsa-page'?' komunikaty':' RSS'),f.url,async()=>{const raw=await fetcher(f.url,{type:'text',redirect:'error'});return f.format==='nsa-page'?parseNsaPage(raw,f):parseNewsFeed(raw,f)},diagnostics)]));
  return classifyNews(Object.fromEntries(pairs),now);
}
