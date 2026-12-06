import test from 'node:test';
import assert from 'node:assert/strict';
import {NEWS_FEEDS,parseNewsFeed,classifyNews,newsAgent} from '../agents/news.mjs';
import {analyzeMarket} from '../core/intelligence.mjs';
import {alertCandidates,summarizeWeek} from '../core/report.mjs';
import cfg from '../config.json' with {type:'json'};

const now=Date.parse('2026-12-05T12:00:00Z'),at=new Date(now).toISOString();
const feed=id=>NEWS_FEEDS.find(f=>f.id===id);
const item=(id,title,url,age=0,excerpt='',links=[])=>({source:feed(id).name,sourceId:id,kind:feed(id).kind,title,url,date:new Date(now-age*3600000).toISOString(),excerpt,links});
const result=rows=>({rows,invalid:0});
const coreReady=result([item('core','Bitcoin Core release','https://bitcoincore.org/en/release/',120)]);
const validMarket={observedAt:at,market:{price:42000,priceAt:at,source:'Test BTC/USD',currency:'USD',change24h:-3,change4h:2,sma4:41700,low4h:41500,previous24hHigh:48000,flow4h:{buyShare:.56,endAt:at}},etf:{stale:false,last:{flowUsd:100000000}}};
test('RSS: verify HTTPS and exact issuer domain; reject impostor, future handled later',()=>{
  const xml='<rss><channel>'+['https://bitcoincore.org/en/a','https://bitcoincore.org.evil.example/a','https://evil@bitcoincore.org/a','http://bitcoincore.org/a'].map(url=>'<item><title>Security notice</title><link>'+url+'</link><pubDate>Sat, 5 Dec 2026 10:00:00 GMT</pubDate></item>').join('')+'</channel></rss>';
  const parsed=parseNewsFeed(xml,feed('core'));assert.equal(parsed.rows.length,1);assert.equal(parsed.invalid,3);
  assert.throws(()=>parseNewsFeed('<html>access denied</html>',feed('core')));
});
test('Atom: alternate link, publication not update date, decoded security excerpt',()=>{
  const xml='<feed><entry><title>Newsletter</title><link rel="self" href="https://bitcoinops.org/feed.xml"/><link rel="alternate" href="https://bitcoinops.org/en/news/"/><published>2026-12-04T00:00:00Z</published><updated>2026-12-05T00:00:00Z</updated><content>&lt;p&gt;Post-quantum signatures&lt;/p&gt;</content></entry></feed>';
  const r=parseNewsFeed(xml,feed('optech'));assert.equal(r.rows[0].url,'https://bitcoinops.org/en/news/');assert.equal(r.rows[0].date,'2026-12-04T00:00:00.000Z');assert.equal(r.rows[0].excerpt,'Post-quantum signatures');
});
test('rumor never promoted, duplicated URL, stale/future news and irrelevant items removed',()=>{
  const a=item('coindesk','Rumor: Bitcoin cryptography hacked?','https://www.coindesk.com/a',1);
  const old=item('coindesk','Bitcoin crash','https://www.coindesk.com/old',169);
  const fut=item('coindesk','Bitcoin crash','https://www.coindesk.com/future',-1);
  const off=item('coindesk','Football match','https://www.coindesk.com/no',0);
  const news=classifyNews({core:coreReady,coindesk:result([a,a,old,fut,off])},now);
  assert.equal(news.counts.unverified,1);assert.equal(news.discarded.duplicate,1);assert.equal(news.discarded.stale,1);assert.equal(news.discarded.future,1);assert.equal(news.discarded.irrelevant,1);assert.equal(news.items.find(i=>i.sourceId==='coindesk').possibleSpeculation,true);
  
  assert.equal(alertCandidates({...validMarket,news},null,cfg,{action:'WAIT',reasons:[]}).some(a=>a.key.startsWith('news-')),false);
});
test('A direct link to issuer is logged as provenance, not factual confirmation',()=>{
  const a=item('core','Bitcoin Core vulnerability','https://bitcoincore.org/en/a',1);
  const b=item('coindesk','Bitcoin may die','https://www.coindesk.com/b',1,'',[a.url+'?utm_source=x']);
  const news=classifyNews({core:result([a]),coindesk:result([b])},now);
  assert.equal(news.items.find(i=>i.url===b.url).status,'unverified');assert.equal(news.items.find(i=>i.url===b.url).evidence[0].url,a.url);
  assert.equal(news.risk.status,'review');
  assert.equal(analyzeMarket({...validMarket,news},cfg).decision.action,'WAIT');
});
test('Core unavailable blocks BUY confirmation; no rumor-driven SELL',()=>{
  const news=classifyNews({},now);assert.equal(news.risk.status,'unknown');
  const a=analyzeMarket({...validMarket,news},cfg);assert.equal(a.decision.action,'WAIT');assert.equal(a.decision.checks.buy.find(c=>c.label.startsWith('Kontrola')).pass,false);
  assert.equal(analyzeMarket(validMarket,cfg).decision.action,'WAIT');
});
test('Technical discussion signals watch, not proof of failure; weekly audit deduplicates items',()=>{
  const a=item('optech','Newsletter','https://bitcoinops.org/a',10,'Post-quantum signatures');
  const news=classifyNews({core:coreReady,optech:result([a])},now);
  assert.equal(news.risk.status,'watch');
  const data={...validMarket,news},r={observedAt:at,data,analysis:analyzeMarket(data,cfg)};
  const s=summarizeWeek([r,r],[],[],new Date(now-7*86400000).toISOString(),at,cfg);
  assert.equal(s.newsAudit.uniqueCounts.analysis,1);assert.equal(s.newsAudit.riskStatuses.watch,2);assert.equal(s.newsAudit.evidence.length,1);assert.equal(s.newsAudit.latestRisk.status,'watch');
});
test('network errors are explicit, not treated as safe',async()=>{
  const diag=[];const news=await newsAgent(diag,now,async()=>{throw new Error('test outage')});
  assert.equal(news.available,0);assert.equal(news.risk.status,'unknown');assert.equal(diag.length,NEWS_FEEDS.length);assert.ok(diag.every(d=>d.status==='error'));
});
test('NSA official cryptography announcements are source facts, not proof BTC is broken',async()=>{
  const {parseNsaPage}=await import('../agents/news.mjs');
  const html='<div class="alist newsrelease"><div class="item"><div class="info"><div class="info-bar"><span class="date">Dec. 2, 2026</span></div><div class="title"><a href="https://www.nsa.gov/Press-Room/Press-Releases-Statements/Press-Release-View/Article/123/notice/">NSA transition to post-quantum cryptography</a></div></div></div></div>';
  const nsa=parseNsaPage(html);
  assert.equal(nsa.rows[0].datePrecision,'day');assert.equal(nsa.rows[0].date,'2026-12-02T00:00:00.000Z');
  const n=classifyNews({core:coreReady,nsa},now);assert.equal(n.risk.status,'watch');assert.equal(n.items[0].status,'official');
  assert.throws(()=>parseNsaPage('<html>access denied</html>'));
});
