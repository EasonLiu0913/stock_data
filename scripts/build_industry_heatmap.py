#!/usr/bin/env python3
"""Build compact, date-locked TWSE industry/sector heatmap from committed data."""
import argparse, hashlib, json, os, re, subprocess
from pathlib import Path
from statistics import mean

WINDOW = 20
DISPLAY = 30
UNIVERSE = 'data_twse/twse_industry_Stock.json'
CLASS = [UNIVERSE, 'data_concept_stocks/electronics-industry-lists.json', 'data_concept_stocks/concept-stock-lists.json']
CALENDAR = 'data_history_sma/trading_days.json'
CACHE = 'data_research/industry-heatmap/source-cache.json'
OUT = 'public/industry-heatmap-data'
MI = 'data_twse_mi_index/{}_twse_mi_index.json'
T86 = 'data_twse_institutional_investors/{}_twse_institutional_investors.json'
CORE = {'1101','2330','2317','2882'}
VERSION = 1

def read(p): return json.loads(Path(p).read_text())
def compact(obj): return json.dumps(obj, ensure_ascii=False, separators=(',', ':'), allow_nan=False) + '\n'
def write(p,obj):
    p=Path(p); p.parent.mkdir(parents=True, exist_ok=True); raw=compact(obj)
    if not p.exists() or p.read_text()!=raw: p.write_text(raw)
def opt(p, default): return read(p) if Path(p).exists() else default

def number(s):
    try:
        n=float(str(s).replace(',','').strip()); return n if abs(n)<float('inf') else None
    except (ValueError,TypeError): return None

def field_map(fields, names):
    if any(n not in fields for n in names): raise ValueError('missing exact fields: '+str(names))
    return [fields.index(n) for n in names]

def parse_mi(payload,date,universe):
    if payload.get('stat')!='OK' or str(payload.get('date'))!=date: raise ValueError('MI_INDEX date/status mismatch '+date)
    cols=['證券代號','成交股數','成交金額','收盤價','漲跌(+/-)','漲跌價差']
    table=next((t for t in payload['tables'] if all(x in t.get('fields',[]) for x in cols)),None)
    if not table: raise ValueError('daily stock table missing '+date)
    ix=field_map(table['fields'],cols); rows={}
    for r in table['data']:
        code, v, a, c, sign, diff=(r[i] for i in ix); code=str(code).strip()
        if code not in universe: continue
        if code in rows: raise ValueError('duplicate stock '+code)
        vol,amount,close,delta=map(number,(v,a,c,diff)); flag=re.sub('<[^>]*>','',str(sign)).strip()
        if vol is None or amount is None or vol<0 or amount<0: raise ValueError('invalid turnover '+code)
        day=None
        if close and close>0 and delta is not None and flag in ('+','-','') and (flag or delta==0):
            signed=abs(delta)*(-1 if flag=='-' else 1); ref=close-signed
            if ref>0: day=round(100*signed/ref,4)
        rows[code]=[close if close and close>0 else None,int(vol),int(amount),day]
    if len(rows)<.95*len(universe) or not CORE.issubset(rows) or any(rows[c][0] is None for c in CORE):
        raise ValueError(f'MI_INDEX coverage {len(rows)}/{len(universe)} or core incomplete {date}')
    if sum(r[2] for r in rows.values())<=0: raise ValueError('zero market turnover')
    return rows

def parse_t86(payload,date,universe):
    if payload.get('stat')!='OK' or str(payload.get('date'))!=date: raise ValueError('T86 date/status mismatch '+date)
    cols=['證券代號','外陸資買賣超股數(不含外資自營商)','投信買賣超股數','自營商買賣超股數(自行買賣)']
    ix=field_map(payload['fields'],cols); rows={}
    for r in payload['data']:
        c=str(r[ix[0]]).strip()
        if c not in universe: continue
        if c in rows: raise ValueError('duplicate T86 '+c)
        vals=[number(r[i]) for i in ix[1:]]
        rows[c]=[int(x) if x is not None else None for x in vals]
    if not CORE.issubset(rows) or len(rows)<.8*len(universe): raise ValueError('T86 coverage insufficient')
    return rows

def groups(universe, fine, themes):
    official={}
    for c,v in sorted(universe.items()): official.setdefault(v['Industry'],[]).append(c)
    result={'industry':[{'id':'I'+str(i),'name':n,'members':cs} for i,(n,cs) in enumerate(sorted(official.items()))]}
    for kind,obj in [('sector',fine),('theme',themes)]:
        out=[]
        for x in obj['lists']:
            cs=sorted({str(s['code']).strip() for s in x['stocks']} & universe.keys())
            if not cs: continue
            out.append({'id':kind+'-'+str(x['id']), 'name':x['name'], 'members':cs})
        result[kind]=sorted(out,key=lambda x:(x['name'],x['id']))
    return result

def file_tree():
    raw=subprocess.check_output(['git','ls-tree','-r','HEAD','--','data_twse_mi_index','data_twse_institutional_investors',*CLASS],text=True)
    return {p:spec.split()[2] for line in raw.splitlines() for spec,p in [line.split('\t',1)]}

def dates_for(tree):
    observed={m.group(1) for p in tree if (m:=re.fullmatch(r'data_twse_mi_index/(20\d{6})_twse_mi_index\.json',p))}
    if not observed: return []
    cal=opt(CALENDAR,{})
    dates=observed|{x.replace('/','') for ds in cal.values() for x in ds if re.fullmatch(r'20\d{2}/\d{2}/\d{2}',x) and min(observed)<=x.replace('/','')<=max(observed)}
    return sorted(dates)[-(WINDOW+DISPLAY):]

def plan(tree,cache):
    dates=dates_for(tree); same=cache.get('version')==VERSION and cache.get('universe_sha')==tree[UNIVERSE]
    cached=cache.get('dates',{}) if same else {}
    needs=[]
    for d in dates:
        old=cached.get(d,{})
        for key,fmt in [('quote',MI),('flow',T86)]:
            path=fmt.format(d); sha=tree.get(path)
            if sha and (old.get(key+'_sha')!=sha or key not in old): needs.append(path)
    return dates,needs,cached

def pct(a,b): return round(100*(a/b-1),4) if a is not None and b is not None and b>0 else None

def snapshot(date,prior,current,universe,tree,run,previous,commit=''):
    quotes=current['quote']; flow=current.get('flow') or {}; rows={}; prev=prior[-1] if prior else {}
    prevrows=prev.get('quote') or {}; ma=prior[-WINDOW:]
    for c,q in sorted(quotes.items()):
        close,vol,amount,day=q; prevq=prevrows.get(c); avg=None
        vols=[d['quote'][c][1] for d in ma if d.get('quote') and c in d['quote']]
        if len(vols)==WINDOW and mean(vols)>0: avg=round(vol/mean(vols),4)
        def horizon(n):
            if len(prior)<n: return None
            x=(prior[-n].get('quote') or {}).get(c); return pct(close,x[0]) if x else None
        rows[c]=[close,day,horizon(3),horizon(5),vol,amount,avg,prevq[2] if prevq else None,*(flow.get(c,[None,None,None]))]
    total=sum(r[5] for r in rows.values()); prevtotal=sum(r[2] for r in prevrows.values()) if prevrows else None
    payload={'version':VERSION,'date':date,'universe':len(universe),'quote_count':len(quotes),'flow_count':len(flow),'total':total,'previous_total':prevtotal,'previous_amounts':{c:r[2] for c,r in prevrows.items()},'rows':rows,'source':{'quote':current['quote_sha'],'flow':current.get('flow_sha') if current.get('flow') else None,'classification':tree[UNIVERSE],'history':[d.get('quote_sha') for d in ma]},'producer_run_id':str(run),'source_commit':commit}
    # Unchanged numerical inputs keep original producer, not a later no-op Action.
    if previous and {k:v for k,v in previous.items() if k not in ('producer_run_id','source_commit')}=={k:v for k,v in payload.items() if k not in ('producer_run_id','source_commit')}: payload['producer_run_id']=previous.get('producer_run_id',''); payload['source_commit']=previous.get('source_commit','')
    return payload

def build(tree,run,cache,commit=''):
    universe=read(UNIVERSE); dates,needs,old=plan(tree,cache); result={}; errors={}
    for d in dates:
        rec=dict(old.get(d,{})); failed={}
        for key,fmt,parser in [('quote',MI,parse_mi),('flow',T86,parse_t86)]:
            path=fmt.format(d); sha=tree.get(path)
            if sha and rec.get(key+'_sha')==sha and key in rec: continue
            rec.pop(key,None); rec.pop(key+'_sha',None)
            if sha:
                try: rec[key]=parser(read(path),d,universe); rec[key+'_sha']=sha
                except (ValueError,KeyError,IndexError,OSError) as e: failed[key]=str(e)
            else: failed[key]='source absent'
        result[d]=rec
        if failed: errors[d]=failed
    published=[]
    for i,d in enumerate(dates):
        if i < max(0,len(dates)-DISPLAY) or not result[d].get('quote'): continue
        path=f'{OUT}/{d}.json'; payload=snapshot(d,[result[x] for x in dates[:i]],result[d],universe,tree,run,opt(path,{}),commit);write(path,payload);published.append(d)
    if not published: raise ValueError('no accepted dates; preserve prior published artifact')
    # Retain current window only in Pages payload, archived source data itself unchanged.
    for p in Path(OUT).glob('20??????.json'):
        if p.stem not in published: p.unlink()
    index={'version':VERSION,'status':'ready','latest':published[-1],'dates':published[::-1],'latest_source_date':dates[-1], 'universe':{c:[v['Name'],v['Industry']] for c,v in sorted(universe.items())}, 'groups':groups(universe,read(CLASS[1]),read(CLASS[2])),'class_sources':{p:tree[p] for p in CLASS},'classification_dates':{p:read(p).get('generated_at') for p in CLASS[1:]},'unavailable':errors,'row_fields':['close','change_1d_pct','close_return_3d_pct','close_return_5d_pct','volume_shares','turnover_ntd','volume_vs_prior20','previous_turnover_ntd','foreign_net_shares','trust_net_shares','dealer_self_net_shares']}
    write(f'{OUT}/index.json',index); write(CACHE,{'version':VERSION,'universe_sha':tree[UNIVERSE],'dates':result})
    return index

def main():
    ap=argparse.ArgumentParser();ap.add_argument('--plan',action='store_true');ap.add_argument('--tree',help='test-only pinned source manifest');a=ap.parse_args();tree=read(a.tree) if a.tree else file_tree();cache=opt(CACHE,{})
    if a.plan:
        dates,needs,_=plan(tree,cache);print('\n'.join(needs),end='\n' if needs else '');return
    commit='' if a.tree else subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip()
    index=build(tree,os.environ.get('GITHUB_RUN_ID','local-test'),cache,commit)
    print(json.dumps({'latest':index['latest'],'latest_source_date':index['latest_source_date'],'dates':len(index['dates']),'stock_count':len(index['universe']),'groups':{k:len(v) for k,v in index['groups'].items()},'unavailable':index['unavailable']},ensure_ascii=False))
if __name__=='__main__': main()
