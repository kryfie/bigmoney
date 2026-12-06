#!/usr/bin/env python3
"""Read-only BTC archive backfill. Build descriptive cohorts, NOT trade probabilities.
No third-party packages, no exchange keys. Archives verified against publisher SHA256.
"""
import argparse, csv, datetime as dt, hashlib, io, json, math, os, re, sys, time, urllib.error, urllib.request, zipfile
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
UTC=dt.timezone.utc
H=3600
SYMBOL='BTCUSDT'
ROOT='https://data.binance.vision/data/'
SCHEMA=1
OUTCOMES=('down','up','none','ambiguous')
COHORTS=[f'{side}:{regime}' for side in ('long','short') for regime in ('all','crash','normal','rally')]
def daystamp(d): return int(dt.datetime.combine(d,dt.time(),UTC).timestamp())
def iso(t): return dt.datetime.fromtimestamp(t,UTC).isoformat().replace('+00:00','Z')
def days(a,b):
    while a<b:
        yield a
        a+=dt.timedelta(days=1)
def months(a,b):
    m=a.replace(day=1)
    while m<b:
        n=(m.replace(day=28)+dt.timedelta(days=4)).replace(day=1)
        yield m,n
        m=n
def get(url):
    for i in range(3):
        try:
            with urllib.request.urlopen(urllib.request.Request(url,headers={'User-Agent':'BigMoneyBTC-history/1.6 research'}),timeout=15) as r:
                body=r.read(3_000_001)
                if len(body)>3_000_000: raise ValueError('response too large')
                return body
        except urllib.error.HTTPError as e:
            if e.code==404:return None
            if i==2:raise
        except (OSError,ValueError):
            if i==2:raise
        time.sleep(1+i)
def archive(path,cache):
    target=cache/path.replace('/','_')
    if target.exists():
        body=target.read_bytes()
        manifest=target.with_suffix('.sha256')
        if manifest.exists() and hashlib.sha256(body).hexdigest()==manifest.read_text().strip():return body
    body=get(ROOT+path)
    if body is None:return None
    raw=get(ROOT+path+'.CHECKSUM')
    if raw is None:raise ValueError('checksum unavailable')
    checksum=raw.decode().split()[0].lower()
    if not re.fullmatch(r'[0-9a-f]{64}',checksum) or hashlib.sha256(body).hexdigest()!=checksum:raise ValueError('checksum mismatch')
    target.write_bytes(body);target.with_suffix('.sha256').write_text(checksum)
    return body
def csv_rows(body):
    if body is None:return []
    with zipfile.ZipFile(io.BytesIO(body)) as z:
        names=z.namelist()
        if len(names)!=1 or z.getinfo(names[0]).file_size>8_000_000:raise ValueError('unexpected archive')
        with z.open(names[0]) as f:return list(csv.reader(io.TextIOWrapper(f,encoding='utf-8-sig')))
def finite(x):
    try:
        v=float(x)
        return v if math.isfinite(v) else None
    except (ValueError,TypeError):return None
def parse_metrics(body,day):
    rows=csv_rows(body)
    if not rows:return {}
    index={k:i for i,k in enumerate(rows[0])}
    fields=('create_time','symbol','sum_open_interest','count_long_short_ratio')
    if not all(k in index for k in fields):raise ValueError('unknown metrics schema')
    out={}; conflicted=set()
    for x in rows[1:]:
        try:
            if x[index['symbol']]!=SYMBOL:continue
            t=int(dt.datetime.fromisoformat(x[index['create_time']]).replace(tzinfo=UTC).timestamp())
            # Always sample the label 10 minutes before the hour. The archive has
            # used both start- and end-of-5-minute labels; this avoids future data.
            if t%H!=50*60 or not daystamp(day)<=t<daystamp(day+dt.timedelta(days=1)):continue
            oi=finite(x[index['sum_open_interest']]);ratio=finite(x[index['count_long_short_ratio']])
            if oi is None or oi<=0 or ratio is None or ratio<0:continue
            key=t+600;value=(oi,ratio/(1+ratio))
            if key in conflicted:continue
            if key in out and out[key]!=value:
                out.pop(key,None);conflicted.add(key);continue
            out[key]=value
        except (IndexError,TypeError):continue
    return out
def timestamp_ms(x):
    n=int(x)
    return n//1000 if n>=10**15 else n # spot files since Jan 2025 are microseconds
def parse_candles(body):
    out={}
    for x in csv_rows(body):
        if not x or not x[0].isdigit():continue
        if len(x)<12:continue
        openms=timestamp_ms(x[0]);closems=timestamp_ms(x[6])
        if openms%3_600_000 or closems!=openms+3_600_000-1:continue
        vals=[finite(x[i]) for i in (1,2,3,4,7,10)]
        if any(v is None for v in vals):continue
        op,hi,lo,cl,vol,buy=vals
        if not (0<lo<=min(op,cl)<=max(op,cl)<=hi and vol>0 and 0<=buy<=vol):continue
        t=openms//1000+H
        if t in out:raise ValueError('duplicate candle')
        out[t]=(cl,hi,lo,vol,buy)
    return out
def metric_file(d,cache):
    return parse_metrics(archive(f'futures/um/daily/metrics/{SYMBOL}/{SYMBOL}-metrics-{d}.zip',cache),d)
def candle_file(d,cache,monthly=False):
    key=d.strftime('%Y-%m') if monthly else str(d)
    return parse_candles(archive(f'spot/{"monthly" if monthly else "daily"}/klines/{SYMBOL}/1h/{SYMBOL}-1h-{key}.zip',cache))
def merge_unique(dest,part):
    for k,v in part.items():
        if k in dest and dest[k]!=v:raise ValueError('conflicting duplicate')
        dest[k]=v
def regime(price_change):
    return 'crash' if price_change<=-10 else 'rally' if price_change>=10 else 'normal'
def first_touch(price,future,hours):
    for _,high,low,_,_ in future[:hours]:
        up=high>=price*1.035;down=low<=price*.965
        if up and down:return 'ambiguous'
        if up:return 'up'
        if down:return 'down'
    return 'none'
def stats(rows):
    cnt=lambda key:{k:sum(r[key]==k for r in rows) for k in OUTCOMES}
    return {'episodes':len(rows),'first4':cnt('first4'),'first24':cnt('first24'),'deep24':sum(r['deep24'] for r in rows)}
def build_cohorts(metrics,candles,start,end):
    events={k:[] for k in COHORTS}
    coverage=0; considered=0
    for t in range(start+24*H,end-24*H+1,H):
        considered+=1
        m,p=metrics.get(t),metrics.get(t-4*H)
        spot=candles.get(t);prior=candles.get(t-24*H)
        recent=[candles.get(t-i*H) for i in range(4)]
        future=[candles.get(t+i*H) for i in range(1,25)]
        if not m or not p or not spot or not prior or any(x is None for x in recent+future):continue
        coverage+=1
        oi,ratio=m; growth=(oi/p[0]-1)*100
        share=sum(x[4] for x in recent)/sum(x[3] for x in recent)
        move=(spot[0]/prior[0]-1)*100
        side='long' if ratio>=.60 and growth>=1.5 and share<=.49 else 'short' if ratio<=.40 and growth>=1.5 and share>=.51 else None
        if side is None:continue
        ev={'t':t,'first4':first_touch(spot[0],future,4),'first24':first_touch(spot[0],future,24),'deep24':any(x[2]<=spot[0]*.937 for x in future)}
        for key in (side+':all',side+':'+regime(move)):
            # Disjoint 24h windows per cohort, first matching hour only.
            if not events[key] or t-events[key][-1]['t']>=24*H:events[key].append(ev)
    cohorts={}
    recent_cut=end-365*24*H
    for k,rows in events.items():
        by={}
        for r in rows:by.setdefault(str(dt.datetime.fromtimestamp(r['t'],UTC).year),[]).append(r)
        cohorts[k]={**stats(rows),'byYear':{y:stats(v) for y,v in sorted(by.items())},'recent365':stats([r for r in rows if r['t']>=recent_cut])}
    return cohorts,coverage,considered
def build(start,end,cache,workers):
    cache.mkdir(parents=True,exist_ok=True)
    metrics={};candles={};failures=[]
    all_days=list(days(start,end))
    with ThreadPoolExecutor(max_workers=workers) as pool:
        def pull(d):
            try:return metric_file(d,cache),None
            except Exception as e:return {},str(e)[:150]
        for i,(d,(part,error)) in enumerate(zip(all_days,pool.map(pull,all_days)),1):
            if error or not part:failures.append({'date':str(d),'kind':'metrics','reason':error or 'empty/missing'})
            merge_unique(metrics,part)
            if i%100==0 or i==len(all_days):print(f'metrics {i}/{len(all_days)}; hours {len(metrics)}',file=sys.stderr,flush=True)
        for a,b in months(start,end):
            part={}
            if a>=start and b<=end:
                try:part=candle_file(a,cache,True)
                except Exception:pass
            if part:
                merge_unique(candles,part)
                # If monthly source contains gaps, recover only dates that need them.
                needed=[d for d in days(max(a,start),min(b,end)) if any(daystamp(d)+(j+1)*H not in part for j in range(24))]
            else:needed=list(days(max(a,start),min(b,end)))
            def get_day(d):
                try:return candle_file(d,cache),None
                except Exception as e:return {},str(e)[:150]
            for d,(p,err) in zip(needed,pool.map(get_day,needed)):
                if err or not p:failures.append({'date':str(d),'kind':'spot','reason':err or 'empty/missing'})
                try:merge_unique(candles,p)
                except ValueError: # prefer no value over silently mixing conflicting bars
                    for k,v in p.items():
                        if k in candles and candles[k]!=v:candles.pop(k,None)
            print(f'candles through {min(b,end)}: {len(candles)}',file=sys.stderr,flush=True)
    cohorts,matched,considered=build_cohorts(metrics,candles,daystamp(start),daystamp(end))
    years=(end-start).days/365.25
    out={'schema':SCHEMA,'kind':'btc-archive-cohorts','source':'Binance Data Vision / BTCUSDT spot + USD-M metrics','createdAt':iso(time.time()),'from':str(start),'toExclusive':str(end),'days':(end-start).days,'hoursMatched':matched,'hoursConsidered':considered,'coverage':matched/considered if considered else 0,'missingFiles':len(failures),'examplesOfMissingFiles':failures[:10],'method':{'oiGrowth4hPct':1.5,'accountShare':.60,'spotShare':.51,'barrierPct':3.5,'deepPct':6.3,'regimePct':10,'minEpisodes':50,'minYears':3,'metricsDelayMinutes':10,'fundingIncluded':False},'cohorts':cohorts}
    return out
def main():
    p=argparse.ArgumentParser()
    p.add_argument('--start',default='2021-01-01');p.add_argument('--end',default=dt.datetime.now(UTC).date().isoformat());p.add_argument('--cache',default='.history-cache');p.add_argument('--out',default='history-model.local.json');p.add_argument('--workers',type=int,default=12);p.add_argument('--upload',action='store_true')
    a=p.parse_args();start,end=dt.date.fromisoformat(a.start),dt.date.fromisoformat(a.end)
    if not dt.date(2021,1,1)<=start<end<=dt.datetime.now(UTC).date() or not 1<=a.workers<=20:raise ValueError('invalid range or worker count')
    result=build(start,end,Path(a.cache),a.workers)
    body=json.dumps(result,ensure_ascii=False,separators=(',',':')).encode()
    Path(a.out).write_bytes(body)
    print(f'Coverage: {result["coverage"]:.1%}, {result["hoursMatched"]} hours, {result["missingFiles"]} missing/failed files')
    for k,v in result['cohorts'].items():print(k,v['episodes'],v['first24'])
    if a.upload:
        if result['days']<365*3 or result['coverage']<.85:raise ValueError('insufficient archive coverage, prior model not overwritten')
        url=os.environ.get('PANEL_URL','').rstrip('/')
        token=os.environ.get('INGEST_TOKEN','')
        if not url.startswith('https://') or not token:raise ValueError('PANEL_URL HTTPS and INGEST_TOKEN required')
        req=urllib.request.Request(url+'/api/history/ingest',data=body,headers={'Authorization':'Bearer '+token,'Content-Type':'application/json','User-Agent':'BigMoneyBTC-History/1.8'},method='POST')
        class NoRedirect(urllib.request.HTTPRedirectHandler):
            def redirect_request(self,*args,**kwargs):return None
        with urllib.request.build_opener(NoRedirect()).open(req,timeout=40) as r:print('History model upload:',r.status)
if __name__=='__main__':main()
