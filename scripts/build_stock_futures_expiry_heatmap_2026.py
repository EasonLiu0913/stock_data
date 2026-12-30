from pathlib import Path
from collections import defaultdict
import csv,hashlib,json,math,datetime,urllib.parse
import numpy as np,pandas as pd
from scipy.stats import spearmanr
root=Path('research'); dest=Path('heatmap/out');dest.mkdir(exist_ok=True,parents=True)
ms=[json.loads(p.read_text()) for p in sorted(Path('upload').glob('stock-futures-expiry-data-2026*.json'))]
assert len(ms)==12
METRICS=[
('market','大盤漲跌','市場','%','TAIEX 同日收盤漲跌。'),
('futures','個股期貨漲跌','期貨','%','期貨最後成交價相對前一交易日；D−7與D+1無同窗同契約比價，不填零。'),
('basis','期現價差','期貨','%','期貨結算價÷現股收盤−1；D0採官方最後結算。'),
('oi','近月未平倉變化','期貨','%','當月（結算後為次月）OI相對前日；D0與D+1剔除到期及轉倉造成的機械性差異。'),
('futvol','期貨成交量比','期貨','倍','期貨日盤成交量÷同窗、同契約前三個交易日均量。'),
('vol','現股成交量比','量價','倍','當日成交股數÷同窗前三個交易日均量。'),
('trend3','現股3日報酬','量價','%','當日收盤相對三個交易日前收盤，至少有同窗基準。'),
('intraday','日內振幅','量價','%','(最高−最低)÷開盤價。'),
('foreign','外資買賣超占量','法人','%','外資及陸資（不含外資自營）淨股數÷現股成交股數。'),
('trust','投信買賣超占量','法人','%','投信淨股數÷現股成交股數。'),
('dealerSelf','自營自行買賣超占量','法人','%','自營自行買賣淨股數÷現股成交股數。'),
('dealerHedge','自營避險買賣超占量','法人','%','自營避險淨股數÷現股成交股數。'),
('totalInst','三大法人合計占量','法人','%','三大法人淨股數合計÷現股成交股數。'),
('top5','前5大買賣方比率差','期貨大戶','pp','全月份期貨前五大買方占OI百分比減賣方占比。不是同一批交易人的淨多。'),
('top10','前10大買賣方比率差','期貨大戶','pp','全月份期貨前十大買方占OI百分比減賣方占比。'),
('top5long','前5大買方集中度','期貨大戶','%','前五大買方口數÷全月份OI。'),
('top5short','前5大賣方集中度','期貨大戶','%','前五大賣方口數÷全月份OI。'),
('margin','融資餘額變化占量','信用','%','上市融資今日餘額減前日餘額（張）×1000÷當日成交股數。'),
('short','融券餘額變化占量','信用','%','上市融券今日餘額減前日餘額（張）×1000÷當日成交股數。'),
('marginutil','融資使用率','信用','%','上市融資今日餘額÷融資限額。'),
('shortMargin','券資比','信用','%','上市融券餘額÷融資餘額。')]
F=[a[0] for a in METRICS]
def val(x):
 try:
  y=float(str(x).replace(',',''))
  return y if math.isfinite(y) else None
 except:return None
def positive(x):return x if x is not None and x>0 else None
def ratio(a,b,mul=1):return a/b*mul if a is not None and positive(b) else None
def ret(a,b):
 v=ratio(a,b)
 return (v-1)*100 if v is not None and positive(a) else None
def mean(xs):return sum(xs)/len(xs) if xs and all(x is not None for x in xs) else None
def clean(x,d=3):
 return round(float(x),d) if x is not None and math.isfinite(float(x)) else None
def dump(path,x):
 path.write_text(json.dumps(x,ensure_ascii=False,separators=(',',':'),allow_nan=False))
I={}
for p in sorted((root/'institutional').glob('*.json')):
 x=json.loads(p.read_text());I[x['date'],x['market']]=x
M={}
for p in sorted((root/'margin').glob('*.json')):
 x=json.loads(p.read_text());M[x['date']]=x
idx=pd.DataFrame(json.load(open(root/'data_twse_market_chart_market_chart.json'))['data']).set_index('date').sort_index()
idx['ma20']=idx.close.rolling(20).mean();idx['ma60']=idx.close.rolling(60).mean()
D=[];S=defaultdict(list);detail_sources={};regimes={};coverage=defaultdict(int)
for m in ms:
 mon=m['month'];dates=m['dates'];ind=idx.loc[dates[6].replace('/','')];assert abs(ind.close-m['marketIndex']['closes'][6])<.01
 reg='bull' if ind.close>ind.ma20>ind.ma60 else 'bear' if ind.close<ind.ma20<ind.ma60 else 'range'
 regimes[mon]={'regime':reg,'expiryDate':m['expiryDate'],'D1index':float(ind.close),'ma20':round(float(ind.ma20),2),'ma60':round(float(ind.ma60),2)}
 p=root/'large-trader'/f'{mon}.csv';raw=p.read_bytes();assert len(raw)>100
 L={}
 for a in csv.DictReader(raw.decode('cp950').splitlines()):
  if (a['到期月份(週別)'] or '').strip()=='999999' and a['交易人類別']=='0':
   L[a['日期'],a['商品(契約)'].strip()]=a
 detail={'month':mon,'dates':dates,'regime':reg,'fieldOrder':['spotReturn','marketReturn']+F,'rows':{},'sources':{'spotFutures':f'./stock-futures-expiry-data-{mon}.json','largeTrader':{'url':'https://www.taifex.com.tw/cht/3/dlLargeTraderFutDown?'+urllib.parse.urlencode({'queryStartDate':dates[0],'queryEndDate':dates[-1]}),'sha256':hashlib.sha256(raw).hexdigest()},'institutional':{},'margin':{}}}
 for d in dates:
  detail['sources']['institutional'][d]={k:{'url':I[d,k]['url'],'sha256':I[d,k]['sha256']} for k in ['TWSE','TPEx'] if (d,k) in I}
  if d in M:detail['sources']['margin'][d]={'url':M[d]['url'],'sha256':M[d]['sha256']}
 for row in m['rows']:
  if row['instrument']=='ETF':continue
  code=row['code'];name=row['name'];market=row['market'];a=row['daily'];contract=row['contract']
  assert len(a)==15
  nm=next(c['name'] for c in row['allContracts'] if c['code']==contract)
  ds=[];S[code].append({'month':mon,'name':name,'market':market,'regime':reg,'pre':row['pre'],'day':row['expiryReturn'],'post':row['post'],'excessPost':row['excessPost']})
  for j,(d,z) in enumerate(zip(dates,a)):
   spot=z[1];bench=m['marketIndex']['dailyReturn'][j];volume=z[5];fut=z[6];o=z[9]
   f={'market':bench,'futures':ret(fut,a[j-1][6]) if j>0 and j!=8 else None,'basis':z[10],'oi':(o/a[j-1][9]-1)*100 if j>0 and j not in [7,8] and o is not None and positive(a[j-1][9]) else None,'futvol':ratio(z[8],mean([x[8] for x in a[j-3:j]])) if (3<=j<=7 or 11<=j) else None,'vol':ratio(volume,mean([x[5] for x in a[j-3:j]])) if j>=3 else None,'trend3':ret(z[0],a[j-3][0]) if j>=3 else None,'intraday':ratio(z[3]-z[4],z[2],100) if z[3] is not None and z[4] is not None else None}
   ins=I.get((d,market),{}).get('data',{}).get(code)
   if ins is not None:
    for k,v in zip(['foreign','trust','dealerSelf','dealerHedge','totalInst'],ins):f[k]=ratio(v,volume,100)
    if positive(volume):coverage['inst'+market]+=1
   # Large-trader contract code has suffix conventions distinct from daily futures; require exact official name.
   v=next((L[d,k] for k in [contract,contract.removesuffix('F')] if (d,k) in L and L[d,k]['商品名稱(契約名稱)'].strip()==nm.strip()),None)
   if v:
    oall=val(v['全市場未沖銷部位數'])
    if positive(oall):
     long=ratio(val(v['前五大交易人買方']),oall,100);short=ratio(val(v['前五大交易人賣方']),oall,100);long10=ratio(val(v['前十大交易人買方']),oall,100);short10=ratio(val(v['前十大交易人賣方']),oall,100)
     if all(x is not None and 0<=x<=100 for x in [long,short,long10,short10]):f.update(top5=long-short,top10=long10-short10,top5long=long,top5short=short);coverage['large']+=1
   zmargin=M.get(d,{}).get('data',{}).get(code) if market=='TWSE' else None
   if zmargin and all(v is not None for v in zmargin):
    old,new,oldS,newS,lim,limS,_=zmargin
    f.update(margin=ratio((new-old)*1000,volume,100),short=ratio((newS-oldS)*1000,volume,100),marginutil=ratio(new,lim,100),shortMargin=ratio(newS,new,100))
    if positive(volume):coverage['margin']+=1
   nx=a[j+1][1] if j<14 else None;nb=m['marketIndex']['dailyReturn'][j+1] if j<14 else None
   y={'same_raw':spot,'same_excess':spot-bench if spot is not None and bench is not None else None,'same_abs':abs(spot) if spot is not None else None,'lead_raw':nx,'lead_excess':nx-nb if nx is not None and nb is not None else None,'lead_abs':abs(nx) if nx is not None else None}
   D.append({'code':code,'month':mon,'regime':reg,'marketType':market,'offset':j-7,**{k:f.get(k) for k in F},**y})
   ds.append([clean(spot),clean(bench)]+[clean(f.get(k)) for k in F])
  detail['rows'][code]=ds
 dump(dest/f'stock-futures-expiry-correlation-detail-{mon}.json',detail)
 print(mon,reg,len(detail['rows']),flush=True)
d=pd.DataFrame(D).replace([np.inf,-np.inf],np.nan)
assert d.shape[0]==44550 and len(S)==254 and len(I)==346 and coverage['large']==44496,coverage
targets=['same_raw','same_excess','same_abs','lead_raw','lead_excess','lead_abs']
groups=['all','bull','bear','range']
# Pairwise complete ranks and Pearson of rank within each stock, calculated from unrounded source values.
def pair(g,a,b):
 p=g[['code',a,b]].dropna()
 if p.empty:return {}
 p=p.copy();p['rx']=p.groupby('code')[a].rank();p['ry']=p.groupby('code')[b].rank()
 p['x2']=p.rx*p.rx;p['y2']=p.ry*p.ry;p['xy']=p.rx*p.ry
 z=p.groupby('code').agg(n=('rx','size'),x=('rx','sum'),y=('ry','sum'),xx=('x2','sum'),yy=('y2','sum'),xy=('xy','sum'))
 den=np.sqrt((z.n*z.xx-z.x*z.x).clip(lower=0)*(z.n*z.yy-z.y*z.y).clip(lower=0))
 v=((z.n*z.xy-z.x*z.y)/den.where(den>0)).clip(-1,1);v=v.where(z.n>=3)
 return {k:(clean(v[k],4),int(z.loc[k,'n'])) for k in z.index}
# independent spot-check against scipy on 2330 and 2449.
for gname in groups:
 q=d if gname=='all' else d[d.regime==gname]
 result={k:{t:[] for t in targets} for k in S}
 for f in F:
  for t in targets:
   p=pair(q,f,t)
   if gname=='all':
    h1=pair(q[q.month<'202607'],f,t);h2=pair(q[q.month>='202607'],f,t)
   for code in S:
    v,n=p.get(code,(None,0));v1,n1=h1.get(code,(None,0)) if gname=='all' else (None,0);v2,n2=h2.get(code,(None,0)) if gname=='all' else (None,0)
    stable=(v is not None and v1 is not None and v2 is not None and n>=115 and n1>=25 and n2>=25 and abs(v)>=.35 and abs(v1)>=.20 and abs(v2)>=.20 and np.sign(v)==np.sign(v1)==np.sign(v2)) if gname=='all' else None
    result[code][t].append([v,n,v1,v2,n1,n2,bool(stable)] if gname=='all' else [v,n])
   for code in ['2330','2449']:
    q1=q[q.code==code][[f,t]].dropna()
    if len(q1)>=3 and q1[f].nunique()>1 and q1[t].nunique()>1:
     v=p.get(code)[0];truth=float(spearmanr(q1[f],q1[t]).statistic);assert abs(v-truth)<=.000051,(f,t,code,v,truth)
 if gname=='all':
  for t in targets:dump(dest/f'stock-futures-expiry-correlation-all-{t}.json',{'regime':gname,'target':t,'rows':{k:v[t] for k,v in result.items()}})
 else:dump(dest/f'stock-futures-expiry-correlation-{gname}.json',{'regime':gname,'rows':result})
 print('matrix',gname,len(result),flush=True)
symbols=[]
for code,events in sorted(S.items()):
 def m(k):
  a=[e[k] for e in events if e[k] is not None];return clean(sum(a)/len(a)) if a else None
 vals=[e['post'] for e in events if e['post'] is not None]
 symbols.append({'code':code,'name':events[-1]['name'],'market':events[-1]['market'],'events':events,'postAvg':m('post'),'excessAvg':m('excessPost'),'win':clean(sum(v>0 for v in vals)/len(vals)*100) if vals else None})
meta={'schemaVersion':1,'generatedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'stockCount':len(S),'eventCount':sum(len(x) for x in S.values()),'stockDays':len(D),'metricOrder':[{'id':k,'label':l,'group':g,'unit':u,'description':de} for k,l,g,u,de in METRICS],'regimes':regimes,'symbols':symbols,'coverage':{'institutionalReports':{k:sum(m==k for _,m in I) for k in ['TWSE','TPEx']},'institutionalStockDays':{k:coverage['inst'+k] for k in ['TWSE','TPEx']},'expectedByMarket':d.groupby('marketType').size().to_dict(),'marginReports':len(M),'marginStockDays':coverage['margin'],'largeTraderStockDays':coverage['large']},'sources':{'originalStudyCommit':'5679ecf100ea5a83406590a71f2ebebfe7fdf828','dataRepoCommit':'6d5588410c6d3321d44964bc9a6c31a91c985bd5','largeTrader':'https://www.taifex.com.tw/cht/3/dlLargeTraderFutView','institutionalTWSE':'https://www.twse.com.tw/zh/trading/fund/t86.html','institutionalTPEx':'https://www.tpex.org.tw/zh-tw/mainboard/trading/major-institutional/detail/day.html','margin':'https://www.twse.com.tw/zh/trading/margin/mi-margn.html'}}
dump(dest/'stock-futures-expiry-correlation-index.json',meta)
print('coverage',meta['coverage'],'sizes',sum(p.stat().st_size for p in dest.glob('*.json')),flush=True)
