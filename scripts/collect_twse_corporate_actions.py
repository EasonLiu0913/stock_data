#!/usr/bin/env python3
"""Collect TWSE corporate-action evidence without changing any price/strategy data."""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import os
import re
import tempfile
import time
import urllib.request
from pathlib import Path
from urllib.parse import urlencode
from zoneinfo import ZoneInfo

TZ = ZoneInfo("Asia/Taipei")
HOST = "https://www.twse.com.tw"
DATA_DIR = "data_twse_corporate_actions"
START_DATE = "20261231"
PASS = {"verified", "verified_empty"}
REQUIRED = (
    "TWT48U", "TWT49U", "TWTC9U", "TWTCAU", "TWTAVU", "TWTAUU",
    "TWTB7U", "TWTB8U", "TWTAWU", "STOP",
)
DATE_RE = re.compile(r"20\d{6}$")
CODE_RE = re.compile(r"[0-9A-Z]{3,12}$")


def now():
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec="milliseconds")


def dayof(instant):
    return dt.datetime.fromisoformat(instant.replace("Z", "+00:00")).astimezone(TZ).strftime("%Y%m%d")


def date(s):
    s = str(s or "").strip()
    if s in ("", "--", "-", "待公告"):
        return None
    m = re.fullmatch(r"(\d{2,3})[年/](\d{1,2})[月/](\d{1,2})日?", s)
    if m:
        y, mo, d = (int(v) for v in m.groups())
        return dt.date(y + 1911, mo, d).strftime("%Y%m%d")
    if re.fullmatch(r"\d{7}", s):
        return dt.date(int(s[:3]) + 1911, int(s[3:5]), int(s[5:])).strftime("%Y%m%d")
    if DATE_RE.fullmatch(s):
        return dt.datetime.strptime(s, "%Y%m%d").strftime("%Y%m%d")
    raise ValueError(f"unknown date form: {s!r}")


def amount(x):
    s = str(x if x is not None else "").strip().replace(",", "")
    return float(s) if re.fullmatch(r"-?\d+(?:\.\d+)?", s) else None


def unit(s):
    m = re.match(r"^\s*([\d,.]+)\s*(?:股|元/股)", str(s))
    return amount(m[1]) if m else None


def iso_event_timestamp(record):
    # Only an original explicit publication timestamp is accepted.
    # Effective dates, source file dates and fetch/observation time are NOT announcements.
    for k in ("公告時間戳", "公告日期時間", "發布日期時間"):
        s = record.get(k)
        if isinstance(s, str):
            try:
                parsed = dt.datetime.fromisoformat(s.replace("Z", "+00:00"))
                if parsed.tzinfo:
                    return parsed.isoformat()
            except ValueError:
                pass
    return None


def query(path, **params):
    return HOST + path + "?" + urlencode({**params, "response": "json"})


def dspec(ident, path, typ, stage, fields, **params):
    return dict(source_id=ident, url=query(path, **params), type=typ, stage=stage,
                fields=fields, bounds=[params["startDate"], params["endDate"]] if "startDate" in params else None)


def specs(day):
    current = dt.datetime.strptime(day, "%Y%m%d").date()
    lo = (current - dt.timedelta(days=44)).strftime("%Y%m%d")
    hi = (current + dt.timedelta(days=7)).strftime("%Y%m%d")
    # Bounded 31-day halt query, covering month transitions and resumptions.
    start_month = (current - dt.timedelta(days=30)).strftime("%Y%m%d")
    r = dict(startDate=lo, endDate=hi)
    ex = "EX_RIGHT_DIVIDEND"
    spl = "ETF_SPLIT"
    red = "CAPITAL_REDUCTION"
    par = "PAR_VALUE_CHANGE"
    return [
        dspec("TWT48U", "/exchangeReport/TWT48U", ex, "preview",
              ["除權除息日期", "股票代號", "名稱", "除權息", "無償配股率", "現金增資配股率", "現金增資認購價", "現金股利"]),
        dspec("TWT49U", "/exchangeReport/TWT49U", ex, "reference_announced",
              ["資料日期","股票代號","股票名稱","除權息前收盤價","除權息參考價","權值+息值","權/息","漲停價格","跌停價格","開盤競價基準","減除股利參考價"], **r),
        dspec("TWTC9U", "/rwd/zh/split/TWTC9U", spl, "preview",
              ["ETF代號","名稱","停止買賣日期","恢復買賣日期","分割(反分割)","分割(反分割)比率"]),
        dspec("TWTCAU","/rwd/zh/split/TWTCAU",spl,"reference_announced",
              ["恢復買賣日期","ETF代號","名稱","分割(反分割)","停止買賣前收盤價格","恢復買賣參考價","漲停價格","跌停價格","開盤競價基準"], **r),
        dspec("TWTAVU","/rwd/zh/reducation/TWTAVU",red,"preview",
              ["股票代號","名稱","停止買賣日期","恢復買賣日期","減資換股率","減資原因","每股退還股款(元)","減資後現金增資配股率","現金增資認購價(元)"]),
        dspec("TWTAUU","/exchangeReport/TWTAUU",red,"reference_announced",
              ["恢復買賣日期","股票代號","名稱","停止買賣前收盤價格","恢復買賣參考價","漲停價格","跌停價格","開盤競價基準","除權參考價","減資原因","詳細資料"], **r),
        dspec("TWTB7U","/rwd/zh/change/TWTB7U",par,"preview",
              ["股票代號","名稱","停止買賣日期","恢復買賣日期","變更股票面額換股率","變更前面額","變更後面額"]),
        dspec("TWTB8U","/exchangeReport/TWTB8U",par,"reference_announced",
              ["恢復買賣日期","股票代號","名稱","停止買賣前收盤價格","恢復買賣參考價","漲停價格","跌停價格","開盤競價基準","詳細資料"], **r),
        dspec("TWTAWU","/rwd/zh/afterTrading/TWTAWU","TRADING_HALT","official_halt",
              ["證券代號","證券名稱","暫停交易日期","暫停交易時間","恢復交易日期","恢復交易時間"],
              startDate=start_month,endDate=day,querytype=3),
        dspec("STOP","/rwd/zh/violation/stop","FINANCIAL_DISTRESS_STOP","current_stop",
              ["證券代號","證券名稱","違反營業細則條款","停止買賣原因","停止買賣開始日期"]),
    ]


def has_bounds(payload, bounds):
    start, end = bounds
    params = payload.get("params") or {}
    a = payload.get("startDate") or payload.get("strDate") or params.get("startDate")
    b = payload.get("endDate") or params.get("endDate")
    if a and b:
        return date(a) == start and date(b) == end
    title = payload.get("title", "")
    m = re.search(r"(\d{2,3}(?:年\d{1,2}月\d{1,2}日|/\d{1,2}/\d{1,2}))\s*(?:至|到)\s*(\d{2,3}(?:年\d{1,2}月\d{1,2}日|/\d{1,2}/\d{1,2}))", title)
    return bool(m and date(m[1]) == start and date(m[2]) == end)


def parse_rows(payload, spec, day):
    if not isinstance(payload,dict):
        raise ValueError("not a JSON object")
    ident = spec["source_id"]
    if ident == "STOP":
        if str(payload.get("stat")).lower() != "ok":
            raise ValueError("STOP stat is not ok")
        rows = [t for t in payload.get("tables", []) if "停止買賣開始日期" in t.get("fields", [])]
        if len(rows) != 1:
            raise ValueError("STOP schema/market not unique")
        payload = dict(rows[0], stat="OK")
        if date(payload["title"].split()[0]) != day:
            raise ValueError("STOP source is not exact current Taipei date")
    # TWTAUU demonstrably returns a bare explicit-empty stat on HTTP 200 when
    # the requested range has no reductions. Unlike a generic error/empty body,
    # this exact endpoint response is a documented negative query result; the
    # requested bounds remain in the immutable URL receipt (not a source echo).
    if ident=="TWTAUU" and payload=={"stat":"很抱歉，沒有符合條件的資料!"} and spec["bounds"]:
        return [], "verified_empty", None
    if spec["bounds"] and not has_bounds(payload, spec["bounds"]):
        raise ValueError("source did not prove requested date range")
    if ident == "TWTAWU" and "全部上市證券" not in payload.get("title", ""):
        raise ValueError("halt report does not prove TWSE listed scope")
    stat = payload.get("stat")
    if stat != "OK":
        if stat not in ("很抱歉，沒有符合條件的資料!", "很抱歉，沒有符合條件的資料！"):
            raise ValueError("unrecognized official status")
        if not spec["bounds"]:
            raise ValueError("unqualified empty snapshot")
        return [], "verified_empty", payload.get("title")
    fields = payload.get("fields")
    rows = payload.get("data")
    if not isinstance(fields, list) or not isinstance(rows,list) or len(fields)!=len(set(fields)) or not set(spec["fields"]).issubset(fields):
        raise ValueError("invalid or changed official schema")
    if any(not isinstance(r,list) or len(r)!=len(fields) for r in rows):
        raise ValueError("row width does not equal schema")
    return [dict(zip(fields,r)) for r in rows], "verified" if rows else "verified_empty", payload.get("title")


def normalize(row, spec):
    g=lambda k: row.get(k)
    t=spec["type"]
    s=spec["stage"]
    code=str(g("股票代號") or g("ETF代號") or g("證券代號") or "").strip()
    name=str(g("股票名稱") or g("名稱") or g("證券名稱") or "").strip()
    event_date=date(g("資料日期") or g("除權除息日期") or g("恢復買賣日期") or g("暫停交易日期") or g("停止買賣開始日期"))
    if not CODE_RE.fullmatch(code) or not name or not event_date:
        raise ValueError("invalid event identity")
    if spec["bounds"] and not spec["bounds"][0] <= event_date <= spec["bounds"][1]:
        raise ValueError("event row lies outside source query")
    vals = dict(announcement_at=iso_event_timestamp(row), announcement_time_unknown=iso_event_timestamp(row) is None)
    if t=="EX_RIGHT_DIVIDEND":
        vals.update(subtype=g("除權息") or g("權/息"),detail_id=g("詳細資料"))
        if s=="preview":
            vals.update(stock_dividend_ratio=amount(g("無償配股率")),cash_issue_ratio=amount(g("現金增資配股率")),
                        cash_issue_price=amount(g("現金增資認購價")),cash_dividend=amount(g("現金股利")),
                        cash_dividend_pending=amount(g("現金股利")) is None)
        else:
            vals.update(previous_close=amount(g("除權息前收盤價")),reference_price=amount(g("除權息參考價")),
                        rights_plus_cash=amount(g("權值+息值")),dividend_deducted_reference=amount(g("減除股利參考價")))
    elif t in ("ETF_SPLIT","CAPITAL_REDUCTION","PAR_VALUE_CHANGE"):
        vals.update(resumption_date=event_date,detail_id=g("詳細資料"))
        if s=="preview":
            vals.update(suspension_start=date(g("停止買賣日期")))
            if t=="ETF_SPLIT":
                vals.update(units_after_before_ratio=amount(g("分割(反分割)比率")),subtype=g("分割(反分割)"))
            elif t=="CAPITAL_REDUCTION":
                vals.update(shares_after_before_ratio=amount(g("減資換股率")),subtype=g("減資原因"),
                            cash_refund_per_share=amount(g("每股退還股款(元)")),cash_issue_ratio=amount(g("減資後現金增資配股率")),
                            cash_issue_price=amount(g("現金增資認購價(元)")))
            else:
                vals.update(shares_after_before_ratio=amount(g("變更股票面額換股率")),par_before=amount(g("變更前面額")),par_after=amount(g("變更後面額")))
        else:
            vals.update(previous_close=amount(g("停止買賣前收盤價格")),reference_price=amount(g("恢復買賣參考價")))
            if t=="CAPITAL_REDUCTION":
                vals.update(subtype=g("減資原因"),ex_right_reference=amount(g("除權參考價")))
    elif t=="TRADING_HALT":
        vals.update(suspension_start=event_date,suspension_time=g("暫停交易時間"),resumption_date=date(g("恢復交易日期")),resumption_time=g("恢復交易時間") or None)
    else:
        vals.update(suspension_start=event_date,resumption_date=None,law=g("違反營業細則條款"),reason=g("停止買賣原因"))
    if s=="reference_announced":
        vals.update(limit_up=amount(g("漲停價格")),limit_down=amount(g("跌停價格")),opening_auction_reference=amount(g("開盤競價基準")))
    if vals.get("suspension_start") and vals.get("resumption_date") and vals["suspension_start"]>=vals["resumption_date"] and t in ("ETF_SPLIT","CAPITAL_REDUCTION","PAR_VALUE_CHANGE"):
        raise ValueError("invalid full-day suspension interval")
    return dict(event_id=f"{t}:{code}:{event_date}",type=t,code=code,name=name,event_date_reported=event_date,
                stage=s,source_id=spec["source_id"],values=vals)


def get_json(url):
    # A bounded ordinary public HTTPS GET only; no credential or access fallback.
    with urllib.request.urlopen(urllib.request.Request(url, headers={"Accept":"application/json","User-Agent":"stock-data-official-corporate-actions/1.0"}), timeout=25) as r:
        raw=r.read(20*1024*1024+1)
        if len(raw)>20*1024*1024:
            raise ValueError("response size limit")
        try:
            payload=json.loads(raw)
        except (ValueError,UnicodeError):
            payload=None
        return r.status,raw,payload


def write_atomic(path, data, immutable=False):
    path.parent.mkdir(parents=True,exist_ok=True)
    if isinstance(data, (dict,list)):
        data=(json.dumps(data,ensure_ascii=False,separators=(",",":"),sort_keys=True)+"\n").encode()
    elif isinstance(data,str):
        data=data.encode()
    if immutable and path.exists():
        if path.read_bytes()!=data:
            raise ValueError(f"immutable evidence already exists with different content: {path}")
        return
    with tempfile.NamedTemporaryFile(dir=path.parent,delete=False) as f:
        f.write(data)
        temp=Path(f.name)
    temp.replace(path)


def sha(b):
    return hashlib.sha256(b).hexdigest()


def fingerprint(observation):
    return sha(json.dumps([observation["source_id"],observation["stage"],observation["values"]],ensure_ascii=False,sort_keys=True,separators=(",",":")).encode())


def record_from(event,receipt):
    return {"source_id":event["source_id"],"stage":event["stage"],"values":event["values"],
            "observed_at":receipt["observed_at"],"source_url":receipt["url"],"evidence_path":receipt.get("raw_path"),
            "evidence_sha256":receipt.get("raw_sha256"),"source_status":receipt["status"],
            "availability_kind":"observed_at_collection"}


def merge(registry,events):
    by_id={x["event_id"]:x for x in registry["events"]}
    for event,receipt in events:
        e=by_id.setdefault(event["event_id"],{k:event[k] for k in ("event_id","type","code","name","event_date_reported")}|{"observations":[]})
        obs=record_from(event,receipt)
        fp=fingerprint(obs)
        prior=[x for x in e["observations"] if x["source_id"]==obs["source_id"] and x["stage"]==obs["stage"]]
        # Remember each revision (including A -> B -> A); identical consecutive content
        # remains proveable by all immutable capture receipts and does not grow the index.
        if prior and fingerprint(prior[-1])==fp:
            continue
        e["observations"].append(obs)
        e["observations"].sort(key=lambda r:r["observed_at"])
    registry["events"]=sorted(by_id.values(),key=lambda x:(x["event_date_reported"],x["type"],x["code"],x["event_id"]))
    return registry


def detail_spec(event):
    # TWSE result detail uses the original filing identifier from the official row.
    # Never derive a share conversion ratio from rounded price arithmetic.
    c=event["code"];v=event["values"];d=event["event_date_reported"]
    if event["type"]=="CAPITAL_REDUCTION" and event["stage"]=="reference_announced":
        m=re.fullmatch(r"([0-9A-Z]{3,12})\s*,\s*(20\d{6})",str(v.get("detail_id") or ""))
        if m and m[1]==c:
            return dict(source_id=f"RED_DETAIL_{c}_{d}",url=query("/rwd/zh/reducation/TWTAVUDetail",STK_NO=c,FILE_DATE=m[2]),detail="reduction",date=d,code=c,base_event=event,filing_date=m[2])
    if event["type"]=="ETF_SPLIT" and event["stage"]=="reference_announced":
        return dict(source_id=f"ETF_DETAIL_{c}_{d}",url=query("/rwd/zh/split/TWTCAUDetail",DataDate=d,StkNo=c),detail="split",date=d,code=c,base_event=event)
    return None


def parse_detail(payload,spec):
    if payload.get("stat")!="OK" or not isinstance(payload.get("fields"),list) or not isinstance(payload.get("data"),list) or len(payload["data"])!=1:
        raise ValueError("detail endpoint not verified")
    fields=payload["fields"];r=payload["data"][0]
    if len(r)!=len(fields):
        raise ValueError("detail row width")
    g=dict(zip(fields,r)).get
    e=spec["base_event"].copy()
    if spec["detail"]=="reduction":
        if str(g("股票代號：")).strip()!=spec["code"] or not g("停止買賣日期："):
            raise ValueError("reduction detail identity mismatch")
        start=date(g("停止買賣日期："))
        ratio=unit(g("每壹仟股換發新股票："))
        if not start or start>=spec["date"] or ratio is None or ratio<=0:
            raise ValueError("missing verified share conversion ratio/interval")
        vals=dict(suspension_start=start,resumption_date=spec["date"],shares_after_before_ratio=ratio/1000,
                  cash_refund_per_share=unit(g("每股退還股款：")),cash_dividend=unit(g("原股每股配發現金股利：")),
                  new_issue_shares=unit(g("減資並(有償)現金增資：")),cash_issue_price=unit(g("每股認購金額：")),
                  source_detail_file_date=spec["filing_date"],announcement_at=None,announcement_time_unknown=True)
    else:
        if date(g("恢復買賣日期"))!=spec["date"] or str(g("ETF代號")).strip()!=spec["code"]:
            raise ValueError("split detail identity mismatch")
        price=amount(g("恢復買賣參考價"))
        if price is None or price<=0:
            return None,"unavailable_placeholder"
        vals=dict(resumption_date=spec["date"],previous_close=amount(g("停止買賣前收盤價格")),reference_price=price,
                  opening_auction_reference=amount(g("開盤競價基準")),announcement_at=None,announcement_time_unknown=True)
    return dict(e,source_id=spec["source_id"],stage="official_schedule_detail",values=vals),"verified"


def capture(spec,day,root,capture_dir,getter=get_json):
    receipt=dict(source_id=spec["source_id"],url=spec["url"],scope="TWSE",stage=spec.get("stage","official_schedule_detail"),
                 requested_range=spec.get("bounds"),required=spec["source_id"] in REQUIRED)
    try:
        status,raw,payload=getter(spec["url"])
        receipt.update(observed_at=now(),http_status=status,raw_sha256=sha(raw))
        p=capture_dir/(spec["source_id"]+(".json" if payload is not None else ".body"));write_atomic(p,raw,immutable=True)
        receipt["raw_path"]=p.relative_to(root).as_posix()
        if status!=200:
            raise ValueError("HTTP "+str(status))
        if "detail" in spec:
            event,st=parse_detail(payload,spec)
            events=[event] if event else []
            receipt.update(status=st,row_count=len(events))
        else:
            rows,st,title=parse_rows(payload,spec,day)
            events=[normalize(row,spec) for row in rows]
            receipt.update(status=st,row_count=len(rows),source_title=title,range_proof=("request_bound_explicit_negative" if st=="verified_empty" and not title else "source_echo") if spec.get("bounds") else None)
        return receipt,events
    except Exception as ex:
        receipt.setdefault("observed_at",now())
        receipt.update(status="unverified",row_count=None,error=str(ex)[:250])
        return receipt,[]


def run(root,getter=get_json,run_id=None):
    started=now();day=dayof(started)
    run_id=run_id or os.environ.get("GITHUB_RUN_ID","local")
    attempt=os.environ.get("GITHUB_RUN_ATTEMPT","1")
    capture_id=re.sub(r"[^0-9A-Za-z-]","",started.replace("+00:00","Z"))+"-"+str(run_id)+"-"+attempt
    if not re.fullmatch(r"[A-Za-z0-9-]+",capture_id):
        raise ValueError("invalid capture identity")
    base=root/DATA_DIR
    capture_dir=base/"observations"/day/capture_id
    registry_path=base/"registry.json"
    registry=json.loads(registry_path.read_bytes()) if registry_path.exists() else {"schema_version":1,"scope":"TWSE","events":[]}
    if registry.get("schema_version")!=1 or registry.get("scope")!="TWSE":
        raise ValueError("unsupported registry schema")
    receipts=[];all_events=[]
    for spec in specs(day):
        receipt,events=capture(spec,day,root,capture_dir,getter=getter)
        receipts.append(receipt);all_events.extend((e,receipt) for e in events)
        time.sleep(.35)
    known={e["event_id"]:{r["source_id"] for r in e["observations"] if r["source_status"] in PASS} for e in registry["events"]}
    details={}
    for e,r in all_events:
        spec=detail_spec(e)
        # historical bootstrap already contains exact filing details; daily new/changed
        # events need new detail attempts, with a bounded number per run.
        if spec and spec["source_id"] not in known.get(e["event_id"],set()):
            if e["type"]=="CAPITAL_REDUCTION" or not any(o["stage"]=="official_schedule_detail" and o["values"].get("units_after_before_ratio") for x in registry["events"] if x["event_id"]==e["event_id"] for o in x["observations"]):
                details[spec["source_id"]]=spec
    detail_failures=0
    for spec in list(details.values())[:12]:
        receipt,events=capture(spec,day,root,capture_dir,getter=getter)
        receipts.append(receipt);all_events.extend((e,receipt) for e in events)
        if receipt["status"] not in PASS: detail_failures+=1
        time.sleep(.35)
    finished=now()
    # Crossed midnight: do not falsely attest exact-day collection; preserve receipts.
    if dayof(finished)!=day:
        status="unverified"
    else:
        status="verified" if set(REQUIRED)=={r["source_id"] for r in receipts if r["required"] and r["status"] in PASS} else "partial"
    manifest=dict(schema_version=1,scope="TWSE",date=day,started_at=started,finished_at=finished,
                  run_id=str(run_id),run_attempt=str(attempt),capture_id=capture_id,status=status,
                  required_sources=list(REQUIRED),sources=receipts,event_observations=len(all_events),
                  detail_pending_count=max(0,len(details)-12)+detail_failures)
    manifest_path=capture_dir/"manifest.json";write_atomic(manifest_path,manifest,immutable=True)
    if dayof(finished)==day:
        # Valid sources from partial captures are still useful and individually proven.
        # No failed response changes the event data.
        merge(registry,all_events)
        write_atomic(registry_path,registry)
        daily=base/"daily"/(day+".json")
        prev=json.loads(daily.read_bytes()) if daily.exists() else None
        captures=prev.get("captures",[]) if prev else []
        captures.append({"path":manifest_path.relative_to(root).as_posix(),"capture_id":capture_id,"status":status,"observed_at":finished,"run_id":str(run_id),"run_attempt":str(attempt)})
        write_atomic(daily,dict(schema_version=1,scope="TWSE",date=day,latest=manifest,captures=captures,
                                latest_verified=manifest if status=="verified" else (prev.get("latest_verified") if prev else None),
                                registry_path=registry_path.relative_to(root).as_posix(),registry_sha256=sha(registry_path.read_bytes()),
                                event_count=len(registry["events"])))
    print(json.dumps({"date":day,"status":status,"capture":str(manifest_path.relative_to(root)),"events":len(all_events),"registry_events":len(registry["events"]),"required_verified":sum(r["required"] and r["status"] in PASS for r in receipts),"required_expected":len(REQUIRED)},ensure_ascii=False))
    return status


def main():
    p=argparse.ArgumentParser();p.add_argument("--root",type=Path,default=Path(__file__).resolve().parent.parent)
    args=p.parse_args()
    return 0 if run(args.root)== "verified" else 2


if __name__=="__main__":
    raise SystemExit(main())
