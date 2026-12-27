#!/usr/bin/env python3
"""Retrospective comparisons of observable market recovery states, no live rule change."""
import argparse
import json
from collections import defaultdict
from pathlib import Path
from statistics import mean
import research_early_rise_confirmation as base

RULES={
 'base':'未加反彈條件（同市場情境基準）',
 'fresh_low':'續跌：當日收低且創前5交易日收盤新低（互斥）',
 'first_rebound':'初反彈：前3日淨跌、當日大盤漲≥1%（互斥）',
 'ma5_recovery':'短線回升：重返MA5或收漲且站上MA5（互斥）',
 'other':'尚未確認／其他（互斥）',
 'ma5_reclaim':'當日收盤由下往上穿越MA5（獨立）',
 'low_reclaim':'盤中跌破前5日最低價，收盤收復（獨立）',
 'breadth60':'當日上市有效股上漲家數≥60%（獨立）',
 'breadth_repair':'上漲家數≥60%且同樣本站上MA20家數增加（獨立）',
 'first_breadth':'初反彈且上漲家數≥60%（獨立）',
 'first_breadth_repair':'初反彈＋廣度及MA20改善（獨立）',
}
PRICE_RULES={k:v for k,v in RULES.items() if k not in ('breadth60','breadth_repair','first_breadth','first_breadth_repair')}
SCOPES=('all','bull','bear','shallow_bear','sideways','deep_bear')
PHASES=('fresh_low','first_rebound','ma5_recovery','other')

def states(chart,diag=None,universe=1052):
    """Closing-date data only. Regime is the existing MA20/MA60 and 60d drawdown contract."""
    diag=diag or {};market=base.market_features(chart);out={};episode=0;was_deep=False
    for i,x in enumerate(chart):
        d=x['date']
        if d not in market:continue
        m=market[d];close=x['close'];prev=chart[i-1]['close'];ret=close/prev-1;prior3=prev/chart[i-4]['close']-1
        ma5=mean(z['close'] for z in chart[i-4:i+1]);prevma5=mean(z['close'] for z in chart[i-5:i])
        prev5=chart[i-5:i];prevlow=min(z['low'] for z in prev5)
        first=prior3<0 and ret>=.01-base.EPS
        reclaim=prev<=prevma5 and close>ma5
        low=x['low']<prevlow and close>prevlow
        fresh=ret<0 and close<min(z['close'] for z in prev5)
        phase='first_rebound' if first else 'ma5_recovery' if reclaim or (ret>0 and close>ma5) else 'fresh_low' if fresh else 'other'
        if m['deep'] and not was_deep:episode+=1
        was_deep=m['deep'];metrics=diag.get(d,{})
        broad=(metrics.get('adequate') and metrics.get('up_n',0)>=max(500,.9*universe) and metrics.get('up_pct') is not None and metrics['up_pct']>=60)
        repair=bool(broad and metrics.get('breadth_ma20_up') is True)
        rules=['base',phase]+[key for key,flag in [('ma5_reclaim',reclaim),('low_reclaim',low),('breadth60',broad),('breadth_repair',repair),('first_breadth',first and broad),('first_breadth_repair',first and repair)] if flag]
        out[d]={'regime':m['regime'],'deep':m['deep'],'episode':episode if m['deep'] else None,'phase':phase,'rules':rules,'index_return_pct':round(ret*100,3),'prior3_pct':round(prior3*100,3),'drawdown60_pct':round(100*(close/max(z['close'] for z in chart[i-59:i+1])-1),3),'above_ma5':close>ma5,'breadth_pct':metrics.get('up_pct'),'above_ma20_pct':metrics.get('above_ma20_pct'),'breadth_ma20_up':metrics.get('breadth_ma20_up')}
    return out

def scopes(state):
    return ['all',state['regime']]+(['deep_bear' if state['deep'] else 'shallow_bear'] if state['regime']=='bear' else [])

def summary(values):
    # Third component records contiguous deep-regime runs, not independent observations.
    result=base.summarize([(d,r) for d,r,_ in values])
    result['deep_runs']=len({e for _,_,e in values if e is not None})
    return result

def stress(values,groups):
    byday=defaultdict(list)
    for d,r,_ in values:byday[d].append(r)
    best=max(byday,key=lambda d:(mean(byday[d]),d)) if byday else None
    return {'excluded_best_base_day':best,'stats':{k:summary([x for x in v if x[0]!=best]) for k,v in groups.items()}}

def index_study(chart,ms):
    records=defaultdict(list)
    for i,x in enumerate(chart):
        d=x['date'];s=ms.get(d)
        if not s or not s['deep'] or i+3>=len(chart):continue
        rr=chart[i+3]['close']/chart[i+1]['open']-1
        for k in s['rules']:
            if k not in PRICE_RULES:continue
            for period in ('full','2024_2025' if d<'20260101' else '2026'):
                records[period,k].append((d,rr,s['episode']))
    stats={period:{k:summary(records[period,k]) for k in PRICE_RULES} for period in ('full','2024_2025','2026')}
    return {'range':[min(ms),chart[-1]['date']],'rules':PRICE_RULES,'stats':stats,'methodology':'Index next-day open to third session close, price return only (no execution instrument/fees). Earlier history lacks matched breadth, so price rules only.'}

def stock_daily(u,chart,dates,bars,daily,expected,ms):
    features={c:base.rolling_features(a) for c,a in bars.items()};diag=expected['diagnostics'];records=defaultdict(list)
    for i,d in enumerate(dates):
        if not diag.get(d,{}).get('adequate') or d not in ms:continue
        fs={c:features[c][i] for c in daily.get(d,set()) if features[c][i]}
        rank={c:f['rs5'] for c,f in fs.items() if 'rs5' in f};cut=base.cutoff(rank.values())
        sig={c for c,f in fs.items() if f['n']>=60 and rank.get(c,-1e9)>=cut-base.EPS and f['dd60']<=-.2+base.EPS and f['ret20']<0 and bars[c][i][3]>bars[c][i][0] and f['close']>f['ma5'] and 30<=f['rsi']<=50}
        assert len(sig)==diag[d]['baseline_signals'],f'baseline mismatch {d}'
        assert sum(fs[c]['volume20']>=base.MIN_LIQUIDITY for c in sig)==diag[d]['liquid_signals'],f'liquidity mismatch {d}'
        for c in sig:
            if fs[c]['volume20']<base.MIN_LIQUIDITY:continue
            rr,_=base.entry_outcome(bars[c],i,1,3)
            if rr is None:continue
            s=ms[d]
            for scope in scopes(s):
                for k in s['rules']:records[scope,k].append((d,rr,s['episode']))
    stats={scope:{k:summary(records[scope,k]) for k in RULES} for scope in SCOPES}
    for scope in ('all','bull','bear','sideways','deep_bear'):
        want=expected['stats']['full'][scope]['base']['3']
        assert {k:v for k,v in stats[scope]['base'].items() if k!='deep_runs'}==want,f'matched baseline changed {scope}'
    return stats,stress(records['deep_bear','base'],{k:records['deep_bear',k] for k in RULES})

def main():
    p=argparse.ArgumentParser();p.add_argument('--root',type=Path,required=True);p.add_argument('--baseline',type=Path,required=True);p.add_argument('--output',type=Path,required=True);p.add_argument('--plans',type=Path,required=True);p.add_argument('--states',type=Path,required=True);a=p.parse_args()
    expected=json.loads(a.baseline.read_text());u,chart,dates,bars,daily,errors=base.read_data(a.root)
    rebuilt,plans=base.compute(u,chart,dates,bars,daily,*expected['range'])
    assert all(v==expected[k] for k,v in rebuilt.items()) and errors==expected['source_errors'],'pinned baseline mismatch'
    ms=states(chart,expected['diagnostics'],len(u));stats,sensitivity=stock_daily(u,chart,dates,bars,daily,expected,ms)
    latest=next(d for d in reversed(dates) if d in ms and expected['diagnostics'].get(d,{}).get('adequate'))
    out={'schema_version':1,'status':'ready','source_commit':expected['source_commit'],'range':expected['range'],'universe':len(u),'accepted_days':sum(x['adequate'] for x in expected['diagnostics'].values()),'total_days':len(expected['diagnostics']),'rules':RULES,'stats':stats,'stress':sensitivity,'index_study':index_study(chart,ms),'latest_state':{'date':latest,**ms[latest]},'methodology':'Latest closed index and matched breadth only, no same-session future. Deep bear as existing benchmark MA and 60-day peak drawdown contract. Phase categories mutually exclusive by priority first rebound, MA5 recovery, fresh low, other; independent flags overlap. Stock 3-day net results match original next-open/third-close and liquidity/price caps. Best baseline signal day exclusion is a descriptive sensitivity, not a trading rule. Contiguous deep-regime runs are not assumed independent.'}
    a.output.write_text(json.dumps(out,ensure_ascii=False,separators=(',',':'))+'\n')
    a.plans.write_text(json.dumps(plans,separators=(',',':')))
    a.states.write_text(json.dumps(ms,separators=(',',':')))
    print(json.dumps({'status':'ready','deep':stats['deep_bear'],'shallow':stats['shallow_bear'],'index':out['index_study'],'latest':out['latest_state'],'stress':sensitivity},ensure_ascii=False),flush=True)
if __name__=='__main__':main()
