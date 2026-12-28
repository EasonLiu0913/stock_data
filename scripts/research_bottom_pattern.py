#!/usr/bin/env python3
"""Independent, causal bottom-pattern research; does not change live selection."""
import argparse, json, math
from pathlib import Path
from collections import defaultdict, Counter
from statistics import mean
from itertools import combinations
import research_early_rise_confirmation as base

HORIZONS=(1,3,5,10)
SCOPES=('all','bull','bear','sideways','deep_bear')
FILTERS={
 'liquid300': (2000,300),
 'liquid100': (2000,100),
 'liquid_any': (2000,None),
 'medium_any': (500,None),
 'all_any': (0,None),
}
RULES={
 'ma20_control':'對照：深跌股紅K收復MA20',
 'triple':'三重底＋頸線突破',
 'triple_vol12':'三重底＋量≥1.2倍',
 'triple_vol15':'三重底＋量≥1.5倍',
 'triple_ma60':'三重底＋站上MA60',
 'inverse':'頭肩底＋頸線突破',
 'inverse_vol12':'頭肩底＋量≥1.2倍',
 'inverse_vol15':'頭肩底＋量≥1.5倍',
 'inverse_ma60':'頭肩底＋站上MA60',
}
def pivot_lows(a,i):
    # Two subsequent completed sessions must already exist at the signal close.
    return [j for j in range(i-57,i-1) if all(a[j][2]<a[k][2] for k in (j-2,j-1))
            and all(a[j][2]<=a[k][2] for k in (j+1,j+2))]

def matched_patterns(a,i):
    """Evaluate only the 60 bars ending at i; candidate never reads future bars."""
    if i<59 or not all(base.continuous(a[k-1],a[k]) for k in range(i-58,i+1)):
        return {}
    cur,prev=a[i][3],a[i-1][3]
    if cur<=a[i][0] or cur<=prev or cur/max(x[3] for x in a[i-59:i+1])>.8+base.EPS:
        return {}
    pivots=pivot_lows(a,i)
    out={}
    for l,m,r in combinations(pivots,3):
        if not (5<=m-l<=25 and 5<=r-m<=25 and 2<=i-r<=15): continue
        lv,mv,rv=(a[j][2] for j in (l,m,r))
        # Two significant intervening rebounds; no subsequent undercut of right shoulder.
        p=max(range(l+1,m),key=lambda j:a[j][1])
        q=max(range(m+1,r),key=lambda j:a[j][1])
        ph,qh=a[p][1],a[q][1]
        if ph<1.08*max(lv,mv) or qh<1.08*max(mv,rv): continue
        if max(ph,qh)/min(ph,qh)>1.15 or min(x[2] for x in a[r+1:i+1])<rv:continue
        # For descending necklines, the latest swing high is a conservative floor;
        # for ascending ones, project the line. Require a fresh close crossing.
        slope=(qh-ph)/(q-p)
        neck=max(qh,qh+slope*(i-q))
        prior_neck=max(qh,qh+slope*(i-1-q))
        if not (prev<=prior_neck+base.EPS and cur>neck+base.EPS):continue
        candidates=[]
        if max(lv,mv,rv)/min(lv,mv,rv)<=1.08:candidates.append('triple')
        if max(lv,rv)/min(lv,rv)<=1.10 and mv<=.97*min(lv,rv):candidates.append('inverse')
        for kind in candidates:
            # One deterministic morphology per pattern/date: latest right pivot,
            # deepest middle, latest left; never optimized by forward return.
            key=(r,-mv,l)
            if kind not in out or key>out[kind][0]:
                out[kind]=(key,{'pivots':[l,m,r],'lows':[lv,mv,rv],
                    'peaks':[p,q],'peak_prices':[ph,qh],'neckline':neck})
    return {k:v[1] for k,v in out.items()}

def outcome(a,i,h,cap):
    e=i+1;z=e+h-1
    if z>=len(a):return None,'immature'
    if not all(base.continuous(a[k-1],a[k]) for k in range(e,z+1)):return None,'missing_or_gap'
    b,ex=a[e],a[z]
    if cap is not None and b[0]>cap:return None,'price_cap'
    if (b[1]==b[2] and b[0]/a[i][3]>=1.095) or (ex[1]==ex[2] and ex[3]/a[z-1][3]<=.905):
        return None,'locked_limit'
    ret=ex[3]/b[0]*(1-base.FEE-base.TAX)/(1+base.FEE)-1
    return ret,None

def compute(u,chart,dates,bars,daily,start,end):
    market=base.market_features(chart)
    feats={c:base.rolling_features(a) for c,a in bars.items()}
    records=defaultdict(list); rejected=defaultdict(Counter); signal_counts=Counter()
    last={};seen=set();details=[];coverage={}
    recent=(__import__('datetime').datetime.strptime(end,'%Y%m%d').date()-__import__('datetime').timedelta(days=29)).strftime('%Y%m%d')
    for i,d in enumerate(dates):
        if not start<=d<=end:continue
        present=daily.get(d,set())
        adequate=len(present)>=.95*len(u) and all(c in present for c in ('1101','2330','2317','2882') if c in u) and d in market
        coverage[d]={'daily':len(present),'adequate':adequate}
        if not adequate:continue
        m=market[d];scopes=['all',m['regime']]+(['deep_bear'] if m['deep'] else [])
        windows=['full']+(['recent'] if d>=recent else [])
        for c in sorted(present):
            f=feats[c][i]
            if not f or f['n']<60 or f['dd60']>-.2+base.EPS:continue
            a=bars[c];cl=a[i][3];p=a[i-1][3]
            vr=a[i][4]/f['volume20']
            ma60=mean(x[3] for x in a[i-59:i+1])
            patterns=matched_patterns(a,i)
            groups={}
            if cl>a[i][0] and cl>p and cl>f['ma20'] and p<=feats[c][i-1]['ma20']:
                groups['ma20_control']=None
            for kind,obj in patterns.items():
                token=(c,kind,*obj['pivots'])
                if token in seen:continue
                seen.add(token)
                groups[kind]=obj
                if vr>=1.2-base.EPS:groups[kind+'_vol12']=obj
                if vr>=1.5-base.EPS:groups[kind+'_vol15']=obj
                if cl>ma60:groups[kind+'_ma60']=obj
            # Same first-pattern event and 10-session cooldown for base/variants.
            allowed=[k for k in ('ma20_control','triple','inverse') if k in groups and i-last.get((c,k),-1000)>=10]
            for k in allowed:last[c,k]=i
            for rule,pat in groups.items():
                if not any(rule==k or rule.startswith(k+'_') for k in allowed):continue
                for filt,(liq,cap) in FILTERS.items():
                    if f['volume20']<liq:continue
                    for w in windows:
                        for scope in scopes:signal_counts[w,scope,filt,rule]+=1
                    for h in HORIZONS:
                        rr,reason=outcome(a,i,h,cap)
                        for w in windows:
                            for scope in scopes:
                                key=(w,scope,filt,rule,h)
                                if rr is None:rejected[key][reason]+=1
                                else:records[key].append((d,rr))
                if rule in ('triple','inverse'):
                    r3,reason=outcome(a,i,3,None)
                    details.append({'date':d,'code':c,'name':u[c].get('Name',c),'pattern':rule,
                        'regime':m['regime'],'deep_bear':m['deep'],'close':cl,
                        'neckline':round(pat['neckline'],2),'pivots':[dates[j] for j in pat['pivots']],
                        'lows':pat['lows'],'volume_ratio':round(vr,3),'avg_volume20':round(f['volume20'],1),
                        'drawdown_pct':round(f['dd60']*100,2),'ma60':round(ma60,2),
                        'entry_3d':a[i+1][0] if r3 is not None else None,
                        'net_3d_pct':round(r3*100,3) if r3 is not None else None,'unfilled_reason':reason})
    stats={}
    for w in ('full','recent'):
        stats[w]={}
        for scope in SCOPES:
            stats[w][scope]={}
            for filt in FILTERS:
                stats[w][scope][filt]={}
                for rule in RULES:
                    stats[w][scope][filt][rule]={}
                    for h in HORIZONS:
                        key=(w,scope,filt,rule,h);x=base.summarize(records[key])
                        x['signals']=signal_counts[w,scope,filt,rule];x['excluded']=dict(rejected[key])
                        assert x['n']+sum(x['excluded'].values())==x['signals']
                        stats[w][scope][filt][rule][str(h)]=x
    return {'schema_version':1,'status':'ready' if coverage and sum(x['adequate'] for x in coverage.values())>=.8*len(coverage) else 'insufficient_coverage',
        'range':[start,end],'recent_start':recent,'universe':len(u),'accepted_days':sum(x['adequate'] for x in coverage.values()),
        'total_days':len(coverage),'coverage':coverage,'rules':RULES,'filters':FILTERS,
        'fee':{'buy':base.FEE,'sell':base.FEE,'tax':base.TAX},'stats':stats,'events':details,
        'methodology':'TWSE listed ordinary stock current universe (survivorship bias). 60 contiguous sessions, 2 sessions right confirmation, three pivots 5–25 trading days apart, right pivot 2–15 days before breakout; two rebounds ≥8%, peak difference ≤15%. Triple lows within 8%; inverse shoulders within 10%, head ≥3% lower. Both may overlap. Neckline projected, floored at latest swing high. Red K fresh close breakout with ≥20% drawdown from 60-session peak close. Each triple once, 10-session symbol/pattern cooldown. Volume ratio prior 20 sessions; variants share base event. Separate MA20 reclaim comparator. 95% exact signal-day coverage + core; prior and exit fallback permitted, >12% gaps excluded. Buy next open, exit holding day close incl entry, net fees/tax, no slippage/portfolio; price cap at actual entry. Missing/immature/locked excluded transparently.'}

def main():
    p=argparse.ArgumentParser()
    p.add_argument('--root',type=Path,required=True);p.add_argument('--source',required=True)
    p.add_argument('--start',default='20260310');p.add_argument('--end',default='20261224')
    p.add_argument('--output',type=Path,required=True);args=p.parse_args()
    u,chart,dates,bars,daily,errors=base.read_data(args.root)
    assert args.start in dates and args.end in dates,'date range missing'
    out=compute(u,chart,dates,bars,daily,args.start,args.end)
    out['source_commit']=args.source;out['source_errors']=errors
    if out['status']!='ready':raise SystemExit('insufficient data coverage')
    args.output.write_text(json.dumps(out,ensure_ascii=False,separators=(',',':'))+'\n')
    print(json.dumps({'status':out['status'],'days':[out['accepted_days'],out['total_days']],
        'event_count':len(out['events']),'all_3d':{k:v['3'] for k,v in out['stats']['full']['all']['liquid100'].items()}},ensure_ascii=False))
if __name__=='__main__':main()
