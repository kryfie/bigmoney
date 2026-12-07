import {ASSETS,MIN,parseOKXCandles} from '../core/intraday.mjs';
export const STREAM_URL='https://ws.okx.com/ws/v5/business';
const subscription={op:'subscribe',args:ASSETS.map(a=>({channel:'candle1m',instId:a+'-USDT-SWAP'}))};
export function streamCandles(message,now){
  if(typeof message!=='string'||message==='pong')return null;
  let m;try{m=JSON.parse(message);}catch{return null;}
  if(m?.arg?.channel!=='candle1m')return null;
  const asset=ASSETS.find(a=>m.arg.instId===a+'-USDT-SWAP');
  if(!asset)return null;
  const rows=parseOKXCandles({code:'0',data:m.data},now);
  return rows.length?{asset,rows}:null;
}
export async function connectStream(request=fetch){
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),6500);
  let res;
  try{res=await request(STREAM_URL,{headers:{Upgrade:'websocket'},redirect:'manual',signal:controller.signal});}
  finally{clearTimeout(timeout);}
  // Do not change host or bypass a rejected WebSocket handshake.
  if(!res.webSocket){
    const raw=res.headers?.get('Retry-After');
    const sec=Number(raw),ms=raw?(Number.isFinite(sec)?Math.max(0,sec*1000):Math.max(0,Date.parse(raw)-Date.now())||0):0;
    throw Object.assign(Error('WebSocket HTTP '+res.status),{retryMs:ms});
  }
  return res.webSocket;
}
export class OKXCandleStream {
  constructor({connect=connectStream,clock=Date.now,onCandles=()=>{},onRetry=()=>{},retry={},enabled=()=>true,timers=true}={}){
    this.connect=connect;this.clock=clock;this.onCandles=onCandles;this.onRetry=onRetry;this.enabled=enabled;this.timers=timers;
    this.retry=retry;this.socket=null;this.timer=null;this.lastMessageAt=null;this.pingAt=null;this.generation=0;this.pending=false;
  }
  snapshot(){return {connected:this.socket?.readyState===1,lastMessageAt:this.lastMessageAt,retryAt:this.retry.until??null,error:this.retry.error??null};}
  fail(message,retryMs=0){
    this.stop();
    const failures=(this.retry.failures||0)+1;
    this.retry={failures,until:this.clock()+Math.max(retryMs,Math.min(15*MIN,MIN*2**Math.min(failures-1,4))),error:String(message).slice(0,160)};
    this.onRetry(this.retry);
  }
  stop(){
    this.generation++;const ws=this.socket;this.socket=null;this.pingAt=null;this.lastMessageAt=null;
    if(this.timer!==null){clearInterval(this.timer);this.timer=null;}
    if(ws){try{ws.close(1000,'Monitor stopped');}catch{}}
  }
  heartbeat(){
    if(!this.enabled()){this.stop();return;}
    if(!this.socket)return;
    const now=this.clock();
    if(this.pingAt!==null&&now-this.pingAt>=10000){this.fail('WebSocket: brak odpowiedzi na ping');return;}
    if(now-this.lastMessageAt>=20000&&this.pingAt===null){
      try{this.socket.send('ping');this.pingAt=now;}catch{this.fail('WebSocket: ping nieudany');}
    }
  }
  async ensure(){
    if(!this.enabled()||this.pending||this.socket?.readyState===1||this.clock()<(this.retry.until||0))return;
    if(this.socket)this.stop();
    this.pending=true;const generation=this.generation;
    try{
      const ws=await this.connect();
      if(generation!==this.generation||!this.enabled()){try{ws.close(1000,'Monitor stopped');}catch{}return;}
      this.socket=ws;this.lastMessageAt=this.clock();this.pingAt=null;
      ws.addEventListener('message',evt=>{
        if(this.socket!==ws)return;
        this.lastMessageAt=this.clock();this.pingAt=null;
        if(evt.data==='pong')return;
        let msg;try{msg=JSON.parse(evt.data);}catch{return;}
        if(msg?.event==='error'){this.fail('WebSocket API '+String(msg.code||'error'));return;}
        if(msg?.event==='notice'){this.fail('WebSocket: komunikat ponownego połączenia');return;}
        if(msg?.event==='subscribe'&&this.retry.failures){this.retry={};this.onRetry(this.retry);}
        const result=streamCandles(evt.data,this.clock());
        if(result){
          if(this.retry.failures){this.retry={};this.onRetry(this.retry);}
          if(this.enabled())this.onCandles(result.asset,result.rows);else this.stop();
        }
      });
      ws.addEventListener('close',()=>{if(this.socket===ws)this.fail('WebSocket: połączenie zamknięte');});
      ws.addEventListener('error',()=>{if(this.socket===ws)this.fail('WebSocket: błąd połączenia');});
      ws.accept?.();
      ws.send(JSON.stringify(subscription));
      if(this.timers)this.timer=setInterval(()=>this.heartbeat(),10000);
    }catch(e){if(generation===this.generation&&this.enabled())this.fail(e?.message||'WebSocket: błąd',e?.retryMs||0);}
    finally{this.pending=false;}
  }
}
