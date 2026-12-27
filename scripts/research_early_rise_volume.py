#!/usr/bin/env python3
"""Separate volume hypotheses on the frozen early-rise universe and price snapshot."""
import argparse
import json
from collections import defaultdict
from pathlib import Path
from statistics import mean
import research_early_rise_confirmation as base

RULES={
    'base':'原策略（相同股票、基準日、隔日開盤）',
    'shrink3':'前3日均量及平均日振幅皆≤更早20日的0.8倍',
    'shrink5':'前5日均量及平均日振幅皆≤更早20日的0.8倍',
    'expand12':'訊號日量≥前3日均量1.2倍',
    'expand15':'訊號日量≥前3日均量1.5倍',
    'expand20':'訊號日量≥前3日均量2倍',
    'normal15':'訊號日量≥前20日均量1.5倍',
    'moderate':'訊號日量為前3日均量1.5～3倍',
    'extreme':'訊號日量≥前3日均量5倍（巨量組）',
    'shrink_expand':'前3日量與振幅均縮＋訊號日量≥前3日均量1.5倍',
    'impulse':'首波放量紅K（≥前3日均量1.5倍；隔日開盤）',
    'impulse_delay3':'首波放量紅K後延至第3日開盤（最早二次突破進場的時間對照）',
    'rebreak_half':'首波後1～3日守實體中點、整理量≤首波1/2，再放量收破首波高；隔日開盤',
    'rebreak_third':'首波後1～3日守實體中點、整理量≤首波1/3，再放量收破首波高；隔日開盤',
    'rebreak_stop':'二次突破1/2組＋收破整理低點時下一交易日開盤出場',
}
SCOPES=('all','bull','bear','sideways','deep_bear')
def span(b):return (b[1]-b[2])/b[3]

def volume_groups(a,i):
    """Use historical bars and signal day only; all denominators exclude signal."""
    if i<25 or not all(base.continuous(a[k-1],a[k]) for k in range(i-24,i+1)):
        raise ValueError('volume features require contiguous 26 bars')
    g=['base']
    shr={}
    for n in (3,5):
        pull=a[i-n:i];ref=a[i-n-20:i-n]
        shr[n]=(mean(x[4] for x in pull)<=.8*mean(x[4] for x in ref)
                and mean(map(span,pull))<=.8*mean(map(span,ref)))
        if shr[n]:g.append('shrink'+str(n))
    ratio=a[i][4]/mean(x[4] for x in a[i-3:i]);normal=a[i][4]/mean(x[4] for x in a[i-20:i])
    for r,threshold in [('expand12',1.2),('expand15',1.5),('expand20',2),('extreme',5)]:
        if ratio>=threshold-base.EPS:g.append(r)
    if normal>=1.5-base.EPS:g.append('normal15')
    if 1.5-base.EPS<=ratio<=3+base.EPS:g.append('moderate')
    if shr[3] and ratio>=1.5-base.EPS:g.append('shrink_expand')
    if ratio>=1.5-base.EPS:g.append('impulse')
    return g

def rebreak(a,i,ratio):
    """First qualifying close after 1--3 quiet sessions; no future confirmation."""
    first=a[i];mid=(first[0]+first[3])/2
    if first[3]<=first[0]:return None
    for n in (1,2,3):
        k=i+n; j=k+1
        if j>=len(a) or not base.continuous(a[k-1],a[k]):return None
        z=a[k]
        if z[2]<mid-base.EPS or z[4]>ratio*first[4]+base.EPS or abs(z[3]-z[0])>.5*(first[3]-first[0])+base.EPS or span(z)>span(first)+base.EPS:
            return None
        if not base.continuous(z,a[j]):return None
        y=a[j]
        if y[3]>first[1]+base.EPS and y[3]>y[0] and y[4]>=1.5*mean(x[4] for x in a[i+1:j])-base.EPS:
            return j,min(x[2] for x in a[i+1:j])
        # If this next bar is another consolidation, next iteration tests its properties.
    return None

def stopped_outcome(a,signal,delay,h,stop):
    """Close-based stop, executable only at following open. No hindsight intraday stop fills."""
    e=signal+delay;last=e+h-1
    rr,reason=base.entry_outcome(a,signal,delay,h)
    # The same price/coverage/limit eligibility makes the exit comparison matched.
    if rr is None:return rr,reason
    for k in range(e,last):
        if a[k][3]<stop:
            b=a[k+1]
            if b[1]==b[2] and b[0]/a[k][3]<=.905:return None,'locked_stop_exit'
            return (b[0]/a[e][0])*(1-base.FEE-base.TAX)/(1+base.FEE)-1,None
    return rr,None

def compute_volume(u,chart,dates,bars,daily,expected):
    features={c:base.rolling_features(a) for c,a in bars.items()};market=base.market_features(chart)
    records=defaultdict(list);start,end=expected['range'];near=expected['recent_start'];diag=expected['diagnostics']
    for i,d in enumerate(dates):
        if not start<=d<=end or not diag.get(d,{}).get('adequate') or d not in market:continue
        fs={c:features[c][i] for c in daily.get(d,set()) if features[c][i]}
        rank={c:f['rs5'] for c,f in fs.items() if 'rs5' in f};cut=base.cutoff(rank.values())
        sig={c for c,f in fs.items() if f['n']>=60 and rank.get(c,-1e9)>=cut-base.EPS and f['dd60']<=-.2+base.EPS and f['ret20']<0 and bars[c][i][3]>bars[c][i][0] and f['close']>f['ma5'] and 30<=f['rsi']<=50}
        assert len(sig)==diag[d]['baseline_signals'],f'baseline signal mismatch {d}'
        assert sum(fs[c]['volume20']>=base.MIN_LIQUIDITY for c in sig)==diag[d]['liquid_signals'],f'liquid signal mismatch {d}'
        m=market[d];scopes=['all',m['regime']]+(['deep_bear'] if m['deep'] else [])
        windows=['full']+(['recent'] if d>=near else [])
        for c in sig:
            if fs[c]['volume20']<base.MIN_LIQUIDITY:continue
            a=bars[c];g=volume_groups(a,i)
            trades=[(1,rule,None) for rule in g]
            if 'impulse' in g:
                trades.append((3,'impulse_delay3',None))
                for ratio,name in [(.5,'rebreak_half'),(1/3,'rebreak_third')]:
                    result=rebreak(a,i,ratio)
                    if result:
                        j,stop=result;trades.append((j+1-i,name,None))
                        if name=='rebreak_half':trades.append((j+1-i,'rebreak_stop',stop))
            for delay,rule,stop in trades:
                for h in base.HORIZONS:
                    rr,reason=(stopped_outcome(a,i,delay,h,stop) if stop is not None else base.entry_outcome(a,i,delay,h))
                    if rr is None:continue
                    for w in windows:
                        for scope in scopes:records[w,scope,rule,h].append((d,rr))
    stats={w:{s:{g:{str(h):base.summarize(records[w,s,g,h]) for h in base.HORIZONS} for g in RULES} for s in SCOPES} for w in ('full','recent')}
    for w in stats:
        for s in SCOPES:assert stats[w][s]['base']==expected['stats'][w][s]['base'],f'baseline results changed {w}/{s}'
    # One common, hindsight-only sensitivity analysis, not a selection criterion.
    byday=defaultdict(list)
    for d,r in records['full','deep_bear','base',3]:byday[d].append(r)
    best=max(byday,key=lambda d:(mean(byday[d]),d)) if byday else None
    stress={g:base.summarize([x for x in records['full','deep_bear',g,3] if x[0]!=best]) for g in RULES}
    return {'schema_version':1,'status':'ready','source_commit':expected['source_commit'],'range':expected['range'],'recent_start':near,'universe':len(u),'accepted_days':sum(b['adequate'] for b in diag.values()),'total_days':len(diag),'rules':RULES,'stats':stats,'stress':{'excluded_best_baseline_day':best,'baseline_day_n':len(byday[best]) if best else 0,'baseline_day_mean_pct':round(mean(byday[best])*100,3) if best else None,'stats':stress},'methodology':'Same original early-rise daily sample, liquidity and cost. Regime assigned at original signal date. Volume and range computed from already closed bars. Secondary breakout confirmation close, then next open; earliest-delay comparator is not exact time matched for later breakouts. Retention counts include mature executable observations. Stop uses next open, excluding locked limit fills. Stress excludes one best baseline average-return signal date from every variant, descriptive only.'}

def main():
    p=argparse.ArgumentParser();p.add_argument('--root',type=Path,required=True);p.add_argument('--baseline',type=Path,required=True);p.add_argument('--output',type=Path,required=True);p.add_argument('--plans',type=Path,required=True);a=p.parse_args()
    expected=json.loads(a.baseline.read_text())
    u,chart,dates,bars,daily,errors=base.read_data(a.root)
    rebuilt,plans=base.compute(u,chart,dates,bars,daily,*expected['range'])
    for k,v in rebuilt.items():assert v==expected[k],f'pinned baseline reconstruction mismatch {k}'
    assert errors==expected['source_errors'],'source coverage changed'
    out=compute_volume(u,chart,dates,bars,daily,expected)
    a.output.write_text(json.dumps(out,ensure_ascii=False,separators=(',',':'))+'\n')
    a.plans.write_text(json.dumps(plans,separators=(',',':')))
    print(json.dumps({'status':out['status'],'accepted_days':out['accepted_days'],'all3':{k:v['3'] for k,v in out['stats']['full']['all'].items()},'deep3':{k:v['3'] for k,v in out['stats']['full']['deep_bear'].items()},'stress':out['stress']},ensure_ascii=False),flush=True)
if __name__=='__main__':main()
