import {ASSETS,MIN,RULES,advance,displayFrame,updateAudit} from '../core/intraday.mjs';
import {collectIntraday,mergeRows} from './intraday-source.mjs';
import {OKXCandleStream} from './intraday-stream.mjs';

const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
const nextMinute=now=>Math.floor(now/MIN)*MIN+MIN+8000;
const day=86400000;
// Single SQLite-backed DO (one instance for BTC and ETH); no changes to D1.
export class IntradayMonitor {
  constructor(ctx,env){
    this.ctx=ctx;this.env=env;this.sql=ctx.storage.sql;this.running=false;
    this.sql.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, payload TEXT NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS assets (asset TEXT PRIMARY KEY,payload TEXT NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, asset TEXT NOT NULL, at INTEGER NOT NULL, pending INTEGER NOT NULL, payload TEXT NOT NULL)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS events_at ON events(at)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS events_pending ON events(asset,pending)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS minutes (asset TEXT NOT NULL, at INTEGER NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(asset,at))');
    this.sql.exec('CREATE INDEX IF NOT EXISTS minutes_at ON minutes(at)');
    // One upstream socket for both instruments. Only completed candles are persisted.
    this.stream=new OKXCandleStream({
      enabled:()=>this.get('enabled',false),
      retry:this.get('streamRetry',{}),onRetry:retry=>this.put('streamRetry',retry),
      onCandles:(asset,rows)=>{
        if(!this.get('enabled',false))return;
        const key='streamCandles:'+asset,old=this.get(key,[]);
        const merged=mergeRows(old,rows,300,Date.now());
        if(JSON.stringify(old)!==JSON.stringify(merged))this.put(key,merged);
      }
    });
  }
  one(query,...args){return this.sql.exec(query,...args).toArray()[0]??null;}
  get(key,fallback=null){const row=this.one('SELECT payload FROM meta WHERE key=?',key);return row?JSON.parse(row.payload):fallback;}
  put(key,data){this.sql.exec('INSERT INTO meta(key,payload) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET payload=excluded.payload',key,JSON.stringify(data));}
  asset(name){const row=this.one('SELECT payload FROM assets WHERE asset=?',name);return row?JSON.parse(row.payload):null;}
  setAsset(asset,data){this.sql.exec('INSERT INTO assets(asset,payload) VALUES(?,?) ON CONFLICT(asset) DO UPDATE SET payload=excluded.payload',asset,JSON.stringify(data));}
  event(event){
    const pending=event.audit&&Object.values(event.audit).some(a=>a.status==='pending')?1:0;
    this.sql.exec('INSERT INTO events(id,asset,at,pending,payload) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET pending=excluded.pending,payload=excluded.payload',event.id,event.asset,event.at,pending,JSON.stringify(event));
  }
  async ensureAlarm(now=Date.now()){
    if(!this.get('enabled',false))return;
    const alarm=await this.ctx.storage.getAlarm();
    if(alarm===null||alarm<now-2*MIN)await this.ctx.storage.setAlarm(now+1000);
  }
  async fetch(req){
    const path=new URL(req.url).pathname;
    if(path==='/watchdog'&&req.method==='POST'){await this.ensureAlarm();return reply({ok:true});}
    if(path==='/start'&&req.method==='POST'){
      this.put('enabled',true);await this.ensureAlarm();
      return reply({ok:true,enabled:true,nextAt:await this.ctx.storage.getAlarm()});
    }
    if(path==='/pause'&&req.method==='POST'){
      this.put('enabled',false);this.stream.stop();await this.ctx.storage.deleteAlarm();
      return reply({ok:true,enabled:false});
    }
    if(path==='/status'&&req.method==='GET'){
      const now=Date.now(),enabled=this.get('enabled',false),lastRun=this.get('lastRun');
      const assets=Object.fromEntries(ASSETS.map(a=>[a,this.asset(a)]));
      const events=this.sql.exec('SELECT payload FROM events WHERE at>=? ORDER BY at DESC LIMIT 50',now-RULES.retentionDays*day).toArray().map(x=>JSON.parse(x.payload));
      return reply({schema:1,rules:RULES,enabled,serverTime:now,lastRun,stream:this.stream.snapshot(),nextAt:await this.ctx.storage.getAlarm(),assets,events});
    }
    if(path==='/replay'&&req.method==='GET'){
      const now=Date.now(),from=now-RULES.retentionDays*day;
      const events=this.sql.exec("SELECT payload FROM events WHERE at>=? AND (id LIKE '%-CONFIRMED' OR json_extract(payload,'$.from')='CONFIRMED') ORDER BY at",from).toArray().map(x=>JSON.parse(x.payload));
      const timeline=this.sql.exec(`SELECT json_extract(payload,'$.at') AS at, asset, json_extract(payload,'$.price') AS price,
        json_extract(payload,'$.priceAt') AS priceAt, json_extract(payload,'$.priceSource') AS priceSource
        FROM minutes WHERE at>=? ORDER BY at`,from).toArray();
      return reply({kind:'big-money-intraday',generatedAt:now,from,events,timeline});
    }
    if(path==='/export'&&req.method==='GET'){
      const now=Date.now(),from=now-RULES.retentionDays*day;
      const events=this.sql.exec('SELECT payload FROM events WHERE at>=? ORDER BY at ASC',from).toArray().map(x=>JSON.parse(x.payload));
      const timeline=this.sql.exec('SELECT payload FROM minutes WHERE at>=? ORDER BY at ASC',from).toArray().map(x=>JSON.parse(x.payload));
      return reply({schema:1,kind:'big-money-intraday',generatedAt:now,from,rules:RULES,enabled:this.get('enabled',false),lastRun:this.get('lastRun'),assets:Object.fromEntries(ASSETS.map(a=>[a,this.asset(a)])),events,timeline});
    }
    return reply({error:'not found'},404);
  }
  async alarm(){
    if(!this.get('enabled',false))return;
    const now=Date.now();
    // Schedule before collecting so transient upstream failures do not stop the loop.
    await this.ctx.storage.setAlarm(nextMinute(now));
    if(this.running)return;
    this.running=true;
    const result={at:now,assets:{}},limits=this.get('sourceLimits',{}); // persist cooldown across eviction
    // Alternate first asset so an IP-based cooldown cannot permanently favor BTC.
    const order=Math.floor(now/MIN)%2===0?ASSETS:[...ASSETS].reverse();
    let lastStarted=null;
    try{
      await this.stream.ensure();
      for(const asset of order){
        if(!this.get('enabled',false))break;
        try{
          if(lastStarted!==null){
            const delay=2200-(Date.now()-lastStarted);
            if(delay>0)await new Promise(r=>setTimeout(r,delay));
          }
          if(!this.get('enabled',false))break;
          lastStarted=Date.now();
          const cache=this.get('sourceCache:'+asset,{});
          const frame=await collectIntraday(asset,{now:lastStarted,getNow:Date.now,cache,limits,stream:{...this.stream.snapshot(),rows:this.get('streamCandles:'+asset,[])}});
          if(!this.get('enabled',false))break;
          const previousData=this.asset(asset),previous=previousData?.state;
          const {state,events}=advance(asset,previous,frame);
          const data=displayFrame(frame,state);
          // First upgrade or an empty source cache: keep the previously displayed real chart only.
          // It is explicitly stale and never enters the engine or audit.
          if(data.price===null&&previousData?.priceSource===data.priceSource&&previousData.price!==null){
            for(const k of ['price','priceAt','chart','levels','m15Range','m15Move'])data[k]=previousData[k];
            data.ready=false;data.spotFresh=false;
          }
          // Atomic storage: state changes, events and audit cannot disagree after eviction.
          this.ctx.storage.transactionSync(()=>{
            this.put('sourceCache:'+asset,cache);this.put('sourceLimits',limits);
            for(const e of events)this.event(e);
            const pending=this.sql.exec('SELECT payload FROM events WHERE asset=? AND pending=1',asset).toArray();
            for(const row of pending){
              const e=JSON.parse(row.payload),updated=updateAudit(e,frame.candles,frame.at,frame.priceSource);
              if(updated!==e)this.event(updated);
            }
            this.setAsset(asset,data);
            const minute={asset,at:frame.at,price:frame.price,priceAt:frame.priceAt,priceSource:frame.priceSource,revision:frame.revision,spotFlowSource:frame.spotFlowSource,futuresFlowSource:frame.futuresFlowSource,spotFlowAt:frame.spotFlowAt,futuresFlowAt:frame.futuresFlowAt,ready:frame.ready,spotBuy:frame.spotBuy,futuresBuy:frame.futuresBuy,okx:frame.okx,gate:frame.gate,levels:frame.levels,phase:state.phase,side:state.side??null,level:state.level??null};
            this.sql.exec('INSERT OR REPLACE INTO minutes(asset,at,payload) VALUES(?,?,?)',asset,Math.floor(frame.at/MIN)*MIN,JSON.stringify(minute));
          });
          result.assets[asset]=frame.ready?'ok':'partial';
        }catch(e){
          result.assets[asset]='error';console.error('Intraday '+asset,String(e?.message||e).slice(0,200));
        }
      }
      result.completedAt=Date.now();this.put('lastRun',result);
      const cutoff=now-RULES.retentionDays*day;
      // Periodic pruning; the tables and indexes remain bounded on the free tier.
      if(now-this.get('prunedAt',0)>=day){
        this.sql.exec('DELETE FROM minutes WHERE at<?',cutoff);
        this.sql.exec('DELETE FROM events WHERE at<?',cutoff);
        this.put('prunedAt',now);
      }
    }finally{
      this.running=false;
      if(!this.get('enabled',false))await this.ctx.storage.deleteAlarm();
    }
  }
}
function stub(env){return env.INTRADAY.get(env.INTRADAY.idFromName('big-money-intraday-v1'));}
export async function intradayRequest(env,path,method){
  if(!env.INTRADAY)return reply({error:'Brak bindingu INTRADAY. Sprawdź wdrożenie Wrangler.'},503);
  return stub(env).fetch('https://intraday.internal'+path,{method});
}
export async function intradayWatchdog(env){
  if(env.INTRADAY){
    const r=await intradayRequest(env,'/watchdog','POST');
    if(!r.ok)throw Error('Intraday watchdog HTTP '+r.status);
  }
}
