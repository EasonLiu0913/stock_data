import argparse
import datetime as dt
import hashlib
import io
import json
import re
from pathlib import Path
from urllib.parse import urljoin, urlparse
from zoneinfo import ZoneInfo

import requests
from bs4 import BeautifulSoup
from openpyxl import load_workbook

URL = "https://www.finra.org/rules-guidance/key-topics/margin-accounts/margin-statistics"
OUT = Path("data_finra/margin_statistics")
FIELDS = ("debit_usd_million", "cash_credit_usd_million", "margin_credit_usd_million")

def month(v):
    if isinstance(v, (dt.date, dt.datetime)):
        return v.strftime("%Y-%m")
    for fmt in ("%b-%y", "%b-%Y", "%Y-%m", "%m/%Y", "%m/%d/%Y", "%Y-%m-%d", "%b %Y"):
        try:
            return dt.datetime.strptime(str(v).strip(), fmt).strftime("%Y-%m")
        except ValueError:
            pass
    return None

def number(v):
    if v is None or str(v).strip() in ("", "-", "—", "N/A"):
        return None
    n = float(str(v).replace(",", "").strip())
    if not n.is_integer() or n < 0:
        raise ValueError(f"Invalid balance: {v}")
    return int(n)

def fetch(url):
    if urlparse(url).scheme != "https" or not (urlparse(url).hostname or "").endswith(".finra.org"):
        raise ValueError("Unexpected source URL")
    from requests.adapters import HTTPAdapter
    from urllib3.util.retry import Retry
    with requests.Session() as s:
        s.mount("https://", HTTPAdapter(max_retries=Retry(total=3, backoff_factor=2, status_forcelist=[429,500,502,503,504])))
        r = s.get(url, timeout=(15,60), headers={"User-Agent":"stock_data FINRA monthly research collector"})
        r.raise_for_status()
        if not (urlparse(r.url).hostname or "").endswith(".finra.org"):
            raise ValueError("Unexpected redirect")
        return r.content

def parse_page(raw):
    soup = BeautifulSoup(raw, "html.parser")
    for table in soup.find_all("table"):
        rows = [[c.get_text(" ", strip=True) for c in tr.find_all(["th","td"])] for tr in table.find_all("tr")]
        header = " ".join(rows[0]).lower() if rows else ""
        if not all(x in header for x in ("debit", "cash", "margin", "credit")):
            continue
        data = {}
        for row in rows[1:]:
            if len(row) == 4 and month(row[0]):
                m = month(row[0])
                if m in data:
                    raise ValueError("Duplicate page month")
                data[m] = dict(zip(FIELDS, map(number,row[1:])))
        if len(data) >= 13 and all(all(v is not None for v in r.values()) for r in data.values()):
            return soup, data
    raise ValueError("FINRA table schema or row count changed")

def parse_history(soup):
    links = [urljoin(URL,a["href"]) for a in soup.select("a[href]") if re.search(r"\.xlsx(?:\?|$)", a["href"], re.I)]
    if not links:
        raise ValueError("Official XLSX link missing")
    for link in links:
        raw = fetch(link)
        wb = load_workbook(io.BytesIO(raw), read_only=True, data_only=True)
        for ws in wb:
            data = {}
            for row in ws.values:
                if len(row) < 2 or not month(row[0]):
                    continue
                m = month(row[0])
                vals = list(row[1:4])
                vals += [None] * (3-len(vals))
                if m in data:
                    raise ValueError("Duplicate workbook month")
                data[m] = dict(zip(FIELDS,map(number,vals)))
            if len(data) >= 300 and min(data) == "1997-01":
                return link, raw, data
    raise ValueError("Historical workbook schema not recognized")

def pct(a,b):
    return round((a/b-1)*100, 6) if b else None

def offset(m,n):
    y,k=map(int,m.split("-"))
    q=y*12+k-1+n
    return f"{q//12:04d}-{q%12+1:02d}"

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--force",action="store_true")
    p.add_argument("--scheduled",action="store_true")
    a=p.parse_args()
    now=dt.datetime.now(dt.timezone.utc)
    local=now.astimezone(ZoneInfo("Asia/Taipei"))
    target=offset(local.strftime("%Y-%m"),-1)
    if a.scheduled and not a.force and (local.day<10 or (OUT/f"{target}.json").exists()):
        print("SKIP: outside collection window or target already saved")
        return
    raw=fetch(URL)
    soup,recent=parse_page(raw)
    latest=max(recent)
    if latest>target:
        raise ValueError("Future/reference month mismatch")
    if latest<offset(target,-1):
        raise ValueError("FINRA data unexpectedly stale")
    if a.scheduled and latest<target:
        print(f"NOT_YET_PUBLISHED: expected={target} latest={latest}")
        return
    link, workbook, history=parse_history(soup)
    for m,r in recent.items():
        if history.get(m)!=r:
            raise ValueError(f"HTML/XLSX mismatch: {m}")
    if max(history)!=latest:
        raise ValueError("Workbook latest month mismatch")
    for m in history:
        if m!="1997-01" and offset(m,-1) not in history:
            raise ValueError(f"Historical gap: {m}")
        if history[m][FIELDS[0]] is None or history[m][FIELDS[0]]<=0:
            raise ValueError(f"Invalid debt: {m}")
    OUT.mkdir(parents=True,exist_ok=True)
    stamp=now.isoformat()
    for m,r in sorted(history.items()):
        path=OUT/f"{m}.json"
        prior=json.loads(path.read_text()) if path.exists() else None
        debt=r[FIELDS[0]]
        cash,margin=r[FIELDS[1]],r[FIELDS[2]]
        credit=cash+margin if cash is not None and margin is not None else None
        obj={"reference_month":m,"source":URL,"unit":"USD million",**r,
             "credit_total_usd_million":credit,"net_debt_usd_million":debt-credit if credit is not None else None,
             "credit_to_debt_pct":round(credit/debt*100,6) if credit is not None else None,
             "mom_pct":pct(debt,history.get(offset(m,-1),{}).get(FIELDS[0])),
             "yoy_pct":pct(debt,history.get(offset(m,-12),{}).get(FIELDS[0])),
             "three_month_pct":pct(debt,history.get(offset(m,-3),{}).get(FIELDS[0])),
             "published_at":None,"first_seen_at":prior.get("first_seen_at",stamp) if prior else stamp,
             "historical_backfill":prior.get("historical_backfill",m!=latest) if prior else m!=latest}
        # Create an append-only observation receipt for each newly observed live vintage.
        # Existing canonical history remains untouched. A receipt created today is
        # available today, not at an inferred historical release date.
        if not prior:
            path.write_text(json.dumps(obj,indent=2)+"\n")
        if prior and prior!=obj or m==latest:
            revision=OUT/"revisions"/m
            revision.mkdir(parents=True,exist_ok=True)
            key=hashlib.sha256(json.dumps(obj,sort_keys=True).encode()).hexdigest()
            receipt=revision/f"{key}.json"
            if not receipt.exists():
                with receipt.open("x") as handle:
                    handle.write(json.dumps({**obj,"observed_at":stamp},indent=2)+"\n")
    print(json.dumps({"status":"PASS","latest":latest,"rows":len(history),"official_html_xlsx_match":True,"latest_values":recent[latest],"workbook_sha256":hashlib.sha256(workbook).hexdigest(),"workbook_url":link},indent=2))
if __name__=="__main__":
    main()
