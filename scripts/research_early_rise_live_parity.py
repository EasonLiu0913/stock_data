#!/usr/bin/env python3
"""Run the browser-confirmation replay and same-clock volume variants, aggregate only."""
import argparse,datetime as dt,json,os,subprocess
from pathlib import Path
from collections import Counter,defaultdict
from concurrent.futures import ThreadPoolExecutor
from research_early_rise_intraday import download,Limiter
from research_early_rise_sameclock_volume import history_curves
from research_early_rise_confirmation import FEE,TAX,summarize
from research_early_rise_rebound import states

RULES={'base':'現行15分確認（不含盤中RS）','rvol12':'加同時段累計量≥1.2倍','rvol15':'加同時段累計量≥1.5倍','estimated_rs':'對照：盤前RS估算觸發價'}
SCOPES=('all','bull','bear','shallow_bear','sideways','deep_bear')
PHASES=('first_rebound','ma5_recovery','fresh_low','other')
def main():
 p=argparse.ArgumentParser();p.add_argument('--plans',type=Path,required=True);p.add_argument('--baseline',type=Path,required=True);p.add_argument('--chart',type=Path,required=True);p.add_argument('--output',type=Path,required=True);a=p.parse_args()
 data=json.loads(a.plans.read_text());base=json.loads(a.baseline.read_text());assert data['source_commit']==base['source_commit']
 chart=json.loads(a.chart.read_text())['data'];market=states(chart,base['diagnostics'],base['universe'])
 start,end=data['date_range'];warm=data['warmup_start'];dates=data['dates'];all_days=data['days']
 days={d:x for d,x in all_days.items() if x['status']=='ready' and x['plans']};codes=sorted({c for x in days.values() for c in x['plans']})
 assert codes and days
 key=os.environ.get('FUGLE_API_KEY','')
 if not key:raise SystemExit('Missing FUGLE_API_KEY')
 iso=lambda x:dt.datetime.strptime(x,'%Y%m%d').date().isoformat()
 lim=Limiter();coverage=defaultdict(Counter);errors=Counter();records=defaultdict(list);signal_counts=defaultdict(Counter)
 def one(code):
  mins,error=download(code,1,iso(warm),iso(end),key,lim)
  entries=[];bydate=[]
  for d,x in days.items():
   if code not in x['plans']:continue
   ref=history_curves(mins,dates,d);p=x['plans'][code];bydate.append((d,p['exit_close'],bool(mins.get(d) and ref is not None)))
   if bydate[-1][2]:entries.append({'date':d,'stock':p['stock'],'mins':mins[d],'ref':ref})
  result=json.loads(subprocess.run(['node','scripts/research_early_rise_live_parity.js','replay'],input=json.dumps(entries),text=True,capture_output=True,check=True).stdout) if entries else []
  it=iter(result);return [(d,sell,ok,next(it) if ok else None) for d,sell,ok in bydate],error
 with ThreadPoolExecutor(max_workers=4) as pool:
  for i,(rows,error) in enumerate(pool.map(one,codes),1):
   if error:errors[error]+=1
   for d,sell,ok,result in rows:
    q=coverage[d];q['planned']+=1
    if not ok:continue
    q['complete_prior20_and_today']+=1
    for rule in result['signals']:signal_counts[d][rule]+=1
    if sell is None:continue
    q['priceable_exit']+=1
    for rule,buy in result['buys'].items():records[d,rule].append((d,(sell/buy)*(1-FEE-TAX)/(1+FEE)-1))
   if i%25==0 or i==len(codes):print('Candidate codes',i,'/',len(codes),'errors',dict(errors),flush=True)
 accepted={d for d,q in coverage.items() if q['complete_prior20_and_today']>=.9*q['planned']}
 def in_scope(d,s):
  x=days[d];return s=='all' or s==x['regime'] or (s=='deep_bear' and x['deep']) or (s=='shallow_bear' and x['regime']=='bear' and not x['deep'])
 def group(ds):
  return {r:{**summarize([v for d in sorted(ds) for v in records[d,r]]),'signal_count':sum(signal_counts[d][r] for d in ds)} for r in RULES}
 stats={s:group({d for d in accepted if in_scope(d,s)}) for s in SCOPES}
 phase={p:group({d for d in accepted if days[d]['deep'] and market.get(days[d]['base_date'],{}).get('phase')==p}) for p in PHASES}
 deep={d for d in accepted if days[d]['deep']};positive=[d for d in deep if records[d,'base']]
 best=max(positive,key=lambda d:(sum(v[1] for v in records[d,'base'])/len(records[d,'base']),d)) if positive else None
 diagnostics={d:{'base_date':x['base_date'],'status':x['status'],'candidate_count':x.get('candidate_count',0),'regime':x.get('regime'),'deep':x.get('deep'),**dict(coverage[d])} for d,x in all_days.items()}
 reconstructed=sum(x['status']!='unavailable' for x in all_days.values())
 blocked=sum(x['status']=='over_monitor_limit' for x in all_days.values())
 ready=len(accepted)>=.8*len(days) and reconstructed>=.95*len(all_days)
 out={'schema_version':1,'status':'ready' if ready else 'insufficient_coverage','source_commit':data['source_commit'],'producer_run_id':os.environ.get('GITHUB_RUN_ID'),'date_range':[start,end],'warmup_start':warm,'candidate_symbols':len(codes),'accepted_days':len(accepted),'total_days':len(all_days),'reconstructed_days':reconstructed,'over_monitor_limit_days':blocked,'candidate_days':len(days),'diagnostics':diagnostics,'source_errors':dict(errors),'rules':RULES,'stats':stats,'deep_phases':phase,'stress':{'excluded_best_base_day':best,'stats':group(deep-{best})},'methodology':'Calls production buildRS and EarlyRiseLive.evaluate. Filter exact default estimated rise <=5%, 20-session mean >=2000 lots, estimated trigger <= min(100,ceiling); exclude days >45 candidates. No intraday RS. Historical open proxies +5s current traded price, closed minutes only for 15-count and cumulative volume; no exact tick timing. Buy following minute open only if still ready, not near limit, <=100; 3rd session close incl entry, fee and tax. Prior20 same-clock volume excludes partial minute. Same data admission all variants, no raw data or actual orders. Source pinned; current universe survivorship bias; no portfolio claim.'}
 a.output.write_text(json.dumps(out,ensure_ascii=False,separators=(',',':'))+'\n');print(json.dumps({k:out[k] for k in ('status','candidate_symbols','accepted_days','total_days','over_monitor_limit_days','stats','deep_phases','stress')},ensure_ascii=False),flush=True)
 if not ready:raise SystemExit('Insufficient matched exact-live coverage')
if __name__=='__main__':main()
