"""Collect completed US index months using Yahoo daily chart data; no synthetic fills."""
import argparse
import datetime as dt
import json
import math
from pathlib import Path
from zoneinfo import ZoneInfo
from urllib.parse import quote
import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

SYMBOLS={"sp500":"^GSPC","nasdaq100":"^NDX","dow":"^DJI","sox":"^SOX","russell2000":"^RUT"}
NY=ZoneInfo("America/New_York")
START=dt.datetime(1996,12,1,tzinfo=NY)
now=dt.datetime.now(NY)
end=now.replace(day=1,hour=0,minute=0,second=0,microsecond=0)
session=requests.Session()
session.headers.update({"User-Agent":"Mozilla/5.0"})
session.mount("https://",HTTPAdapter(max_retries=Retry(total=3,backoff_factor=2,status_forcelist=[429,500,502,503,504])))
out=Path("public/data/finra-margin/monthly-indices.json")
parser=argparse.ArgumentParser()
parser.add_argument("--skip-existing",action="store_true")
args=parser.parse_args()
expected=(end.date()-dt.timedelta(days=1)).strftime("%Y-%m")
if args.skip_existing and out.exists():
    old=json.loads(out.read_text())
    if old.get("aligned_months") and old["aligned_months"][-1]==expected and all(old.get("series",{}).get(k,{}).get("symbol")==v for k,v in SYMBOLS.items()):
        print(f"SKIP: verified completed month {expected} already exists")
        raise SystemExit(0)
series={}
for key,symbol in SYMBOLS.items():
    errors=[]
    for host in ("query1.finance.yahoo.com","query2.finance.yahoo.com"):
        try:
            url=f"https://{host}/v8/finance/chart/{quote(symbol,safe='')}"
            response=session.get(url,params={"period1":int(START.timestamp()),"period2":int(end.timestamp()),"interval":"1d"},timeout=(15,90))
            response.raise_for_status()
            chart=response.json()["chart"]
            if chart.get("error"): raise ValueError(chart["error"])
            result=chart["result"][0]
            if result["meta"]["symbol"]!=symbol: raise ValueError("Symbol mismatch")
            stamps=result["timestamp"]
            closes=result["indicators"]["quote"][0]["close"]
            if len(stamps)!=len(closes): raise ValueError("Array length mismatch")
            months={}
            for stamp,close in zip(stamps,closes):
                day=dt.datetime.fromtimestamp(stamp,NY).date()
                if day>=end.date() or day<START.date(): continue
                if close is None or not math.isfinite(close) or close<=0: continue
                month=day.strftime("%Y-%m")
                date=day.isoformat()
                if month not in months or date>months[month]["market_date"]:
                    months[month]={"market_date":date,"close":close}
            if not months: raise ValueError("No valid daily observations")
            expected=(end.date()-dt.timedelta(days=1)).strftime("%Y-%m")
            if expected not in months: raise ValueError(f"Missing latest completed month {expected}")
            if (dt.date.fromisoformat(expected+"-01").replace(day=28)+dt.timedelta(days=4)).replace(day=1)-dt.date.fromisoformat(months[expected]["market_date"])>dt.timedelta(days=5): raise ValueError("Latest close too far from month end")
            series[key]={"symbol":symbol,"source":"yahoo_finance_chart","source_host":host,"months":dict(sorted(months.items()))}
            print(f"{key}: {len(months)} months, {min(months)} to {max(months)}")
            break
        except (requests.RequestException,ValueError,KeyError,IndexError,TypeError) as exc:
            errors.append(f"{host}: {exc}")
    else:
        raise RuntimeError(f"{symbol}: {errors}")
# Cross-check the actual last available trading date of each month across all five US indices.
# A missing month or conflicting terminal date is explicitly excluded rather than filled.
common=set.intersection(*(set(s["months"]) for s in series.values()))
aligned=sorted(m for m in common if len({s["months"][m]["market_date"] for s in series.values()})==1)
if not aligned or aligned[-1]!=(end.date()-dt.timedelta(days=1)).strftime("%Y-%m"):
    raise ValueError("Latest month cannot be aligned across five indices")
if len(aligned)<120: raise ValueError("Insufficient common historical coverage")
payload={"schema_version":1,"price_type":"unadjusted index close; not total return","series":series,"aligned_months":aligned,"excluded_common_months":sorted(common-set(aligned))}
# Keep unchanged output deterministic.
out.parent.mkdir(parents=True,exist_ok=True)
out.write_text(json.dumps(payload,ensure_ascii=False,separators=(",",":"))+"\n")
print(f"PASS aligned months={len(aligned)} first={aligned[0]} last={aligned[-1]}")
