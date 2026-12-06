import datetime as dt, io, unittest, zipfile, sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'agents'))
import history as h
def archive(text):
    b=io.BytesIO()
    with zipfile.ZipFile(b,'w') as z:z.writestr('x.csv',text)
    return b.getvalue()
class HistoryTests(unittest.TestCase):
    def test_metrics_timestamp_and_duplicates(self):
        day=dt.date(2021,1,1)
        header='create_time,symbol,sum_open_interest,count_long_short_ratio\n'
        r='2021-01-01 00:50:00,BTCUSDT,100,3\n'
        data=archive(header+r+r+'2021-01-01 01:00:00,BTCUSDT,999,5\n')
        rows=h.parse_metrics(data,day)
        self.assertEqual(rows,{h.daystamp(day)+h.H:(100,.75)})
        conflicting=archive(header+r+'2021-01-01 00:50:00,BTCUSDT,200,3\n')
        self.assertEqual(h.parse_metrics(conflicting,day),{})
    def test_candles_microseconds_and_milliseconds(self):
        t=1735689600000
        def row(f):
            return f'{t*f},100,105,95,101,1,{(t+3600000)*f-1},1000,3,1,480,0\n'
        for f in (1,1000):
            rows=h.parse_candles(archive(row(f)))
            self.assertEqual(rows[t//1000+h.H],(101,105,95,1000,480))
    def test_barriers_ambiguous_never_guessed(self):
        self.assertEqual(h.first_touch(100,[(100,104,96,10,5)],1),'ambiguous')
        self.assertEqual(h.first_touch(100,[(100,102,98,10,5),(100,104,98,10,5)],2),'up')
        self.assertEqual(h.first_touch(100,[(100,102,98,10,5),(100,102,96,10,5)],2),'down')
    def test_disjoint_windows_and_separate_regimes(self):
        start=h.daystamp(dt.date(2024,1,1));end=start+120*h.H
        metrics={};candles={}
        for i in range(121):
            t=start+i*h.H
            metrics[t]=(100*1.006**i,.7)
            p=100 if i<48 else 85
            candles[t]=(p,p*1.01,p*.99,100,.48*100)
        cohorts,coverage,considered=h.build_cohorts(metrics,candles,start,end)
        self.assertEqual(coverage,considered)
        self.assertEqual(cohorts['long:all']['episodes'],4)
        self.assertEqual(cohorts['long:crash']['episodes'],1)
        self.assertEqual(cohorts['short:all']['episodes'],0)
        self.assertEqual(sum(cohorts['long:all']['first24'].values()),4)
if __name__=='__main__':unittest.main()
