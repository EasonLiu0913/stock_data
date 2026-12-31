#!/usr/bin/env python3
"""Offline validation of an authorized single-stock HTML export. No network access."""
import argparse, hashlib, html, json, pathlib, re
from datetime import date

SOURCES = {
    "yuanta": "https://jdata.yuanta.com.tw/z/ZC/ZCO/ZCO_{code}.djhtm",
    "sinopac": "https://stockchannelnew.sinotrade.com.tw/z/zc/zco/zco_{code}.djhtm",
}
def strip(s):
    return html.unescape(re.sub(r"<[^>]+>", "", s)).strip()
def num(s):
    if not re.fullmatch(r"[0-9,]+",s): raise ValueError("invalid integer")
    return int(s.replace(",",""))
def parse(raw, source, code, target):
    if source not in SOURCES or not re.fullmatch(r"[0-9A-Z]{4,8}",code):
        raise ValueError("unsupported source or stock")
    if date.fromisoformat(target).isoformat() != target: raise ValueError("date must be ISO")
    text=raw.decode("cp950" if b"big5" in raw[:4000].lower() else "utf-8", errors="strict")
    title=re.search(r"<title>(.*?)</title>",text,re.S|re.I)
    if not title or not re.search(r"(?<![0-9A-Z])"+re.escape(code)+r"(?![0-9A-Z])",strip(title[1])):
        raise ValueError("stock title mismatch or inaccessible")
    update=re.search(r"最後更新日[：:]\s*(\d{4}/\d{2}/\d{2})",text)
    period=[re.search(r"var\s+getYMD"+n+r"\s*=\s*'([^']+)'",text) for n in ("1","2")]
    expected=target.replace("-","/")
    if not update or update[1]!=expected or any(not x or x[1]!=expected for x in period):
        raise ValueError("target date or one-day period unproven")
    if "單位：張" not in text and "單位:張" not in text:
        raise ValueError("unit unproven")
    rows=[]
    for row in re.findall(r"<tr\b[^>]*>(.*?)</tr>",text,re.I|re.S):
        td=[strip(x) for x in re.findall(r"<td\b[^>]*>(.*?)</td>",row,re.I|re.S)]
        if len(td)==10 and all(re.fullmatch(r"[0-9,]+",td[i]) for i in (1,2,3,6,7,8)):
            rows.append(td)
    totals=re.search(r"合計買超張數.*?<td[^>]*>([\d,]+)</td>.*?合計賣超張數.*?<td[^>]*>([\d,]+)</td>",text,re.S|re.I)
    if len(rows)!=15 or not totals:
        raise ValueError("incomplete top15 table")
    b,s=map(num,totals.groups())
    if len({r[0] for r in rows})!=15 or len({r[5] for r in rows})!=15:
        raise ValueError("duplicate branch names")
    # Totals may differ from sums of individually rounded rows. Each row +/-0.5 lot.
    if abs(sum(num(r[3]) for r in rows)-b)>8 or abs(sum(num(r[8]) for r in rows)-s)>8:
        raise ValueError("total reconciliation failed")
    return {"source":source,"url":SOURCES[source].format(code=code),"stock_id":code,
            "trade_date":target.replace("-",""),"period":"1d","unit":"lots",
            "buy_top15_lots":b,"sell_top15_lots":s,"raw_sha256":hashlib.sha256(raw).hexdigest(),
            "scope":"top15 only","status":"FORMAT_VERIFIED_NOT_LICENSED",
            "full_market_eligible":False,"full_branch_replacement":False}
def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--source",choices=SOURCES,required=True)
    p.add_argument("--code",required=True)
    p.add_argument("--date",required=True)
    p.add_argument("--html",type=pathlib.Path,required=True)
    a=p.parse_args()
    print(json.dumps(parse(a.html.read_bytes(),a.source,a.code,a.date),ensure_ascii=False,indent=2))
if __name__=="__main__":main()
