#!/usr/bin/env python3
"""Public, append-only market intelligence research (stdlib only)."""
from __future__ import annotations
import argparse, concurrent.futures, datetime as dt, email.utils, hashlib, html, json, pathlib, re, statistics, urllib.parse, urllib.request, urllib.error, xml.etree.ElementTree as ET
from html.parser import HTMLParser
from zoneinfo import ZoneInfo
try:
    from market_event_clusters import cluster_events
except ModuleNotFoundError:
    from scripts.market_event_clusters import cluster_events

UTC=dt.timezone.utc
NY=ZoneInfo("America/New_York")
TAIPEI=ZoneInfo("Asia/Taipei")
ROOT=pathlib.Path(__file__).resolve().parents[1]
UA="Mozilla/5.0 (stock_data public research; https://github.com/EasonLiu0913/stock_data)"
def stamp(t): return t.astimezone(UTC).isoformat(timespec="seconds").replace("+00:00","Z")
def when(s): return dt.datetime.fromisoformat(s.replace("Z","+00:00"))
def clean(s): return re.sub(r"\s+"," ",html.unescape(re.sub(r"<[^>]+>","",str(s or "")))).strip()
def link(s):
    u=urllib.parse.urlsplit(s or "")
    if u.scheme not in ("https","http") or not u.netloc: raise ValueError("invalid public link")
    return urllib.parse.urlunsplit((u.scheme,u.netloc,u.path,u.query,""))
def publisher_host(url):
    try:return (urllib.parse.urlsplit(url or "").hostname or "").removeprefix("www.")
    except ValueError:return ""
def identity(title): return hashlib.sha256(re.sub(r"[\W_]+","",title.casefold()).encode()).hexdigest()[:24]
def read_url(url):
    req=urllib.request.Request(link(url),headers={"User-Agent":UA,"Accept":"application/json,application/rss+xml,application/xml,text/xml,*/*"})
    with urllib.request.urlopen(req,timeout=25) as f:
        raw=f.read(4_000_001)
        if len(raw)>4_000_000: raise ValueError("response oversized")
        return raw
def date_value(raw):
    if not raw:return None,None
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}",raw):
        dt.date.fromisoformat(raw);return raw,"date"
    try: t=email.utils.parsedate_to_datetime(raw)
    except (ValueError,TypeError):t=dt.datetime.fromisoformat(raw.replace("Z","+00:00"))
    if t.tzinfo is None:raise ValueError("time lacks zone")
    return stamp(t),"timestamp"
def event(src,title,url,pub,publisher=None,publisher_url=None,tickers=(),status=None):
    title=clean(title); publisher=clean(publisher or src.get("publisher") or src["name"]); publisher_url=publisher_url or src.get("publisher_url")
    if src["trust"]=="aggregator" and title.endswith(" - "+publisher):title=title[:-(len(publisher)+3)].strip()
    if not title:return None
    pub,precision=date_value(pub)
    if not pub:return None
    explicit=set(src.get("tickers",[]))|set(tickers)
    explicit.update(re.findall(r"\b(?:NASDAQ|NYSE(?: American)?|AMEX|NYSEARCA)\s*:\s*([A-Z]{1,5})\b",title))
    return {"id":identity(title)+"-"+pub[:10],"title":title,"url":link(url),"published_at":pub,"precision":precision,"source_id":src["id"],"publisher":publisher,"publisher_url":publisher_url if publisher_url and publisher_url.startswith("https://") else None,"trust":src["trust"],"tickers":sorted(explicit),"status":status or ("報導／待查證" if src["trust"]=="aggregator" else "公開公告")}
# Public content retention is policy-bound; no body is copied merely because a URL is public.
CONTENT_NS="{http://purl.org/rss/1.0/modules/content/}encoded"
GOV_HOSTS={"federal_register":{"www.federalregister.gov","www.govinfo.gov","govinfo.gov","federalregister.gov"},"ustr":{"ustr.gov","www.ustr.gov"},"doe":{"energy.gov","www.energy.gov"},"fda":{"fda.gov","www.fda.gov"},"nasa":{"nasa.gov","www.nasa.gov","science.nasa.gov"},"fed_press":{"www.federalreserve.gov","federalreserve.gov"},"moea_news":{"www.moea.gov.tw","moea.gov.tw"}}
def body_allowed_url(src,url):
    try:
        u=urllib.parse.urlsplit(url or "")
        return u.scheme=="https" and u.hostname in GOV_HOSTS.get(src["id"],set()) and not u.username and not u.password and u.port in (None,443) and not (src["id"]=="nasa" and "/image-article/" in u.path)
    except ValueError:return False
class SameGovernmentRedirect(urllib.request.HTTPRedirectHandler):
    def __init__(self,src):self.src=src
    def redirect_request(self,req,fp,code,msg,headers,newurl):
        if not body_allowed_url(self.src,newurl):raise ValueError("content redirect outside authorized source")
        return super().redirect_request(req,fp,code,msg,headers,newurl)
def read_government_body(src,url):
    if not body_allowed_url(src,url):raise ValueError("outside authorized source")
    req=urllib.request.Request(url,headers={"User-Agent":UA,"Accept":"text/plain,text/html,application/json"})
    with urllib.request.build_opener(SameGovernmentRedirect(src)).open(req,timeout=12) as f:
        raw=f.read(4_000_001)
        if len(raw)>4_000_000:raise ValueError("body oversized")
        return raw
def body_text(raw):
    # Exclude executable markup and media; preserve the supplied prose and byline.
    raw=re.sub(r"<(script|style)\b[^>]*>.*?</\1\s*>","",str(raw or ""),flags=re.I|re.S)
    raw=re.sub(r"</(?:p|div|li|h[1-6])\s*>|<br\s*/?>","\n",raw,flags=re.I)
    return "\n".join(clean(line) for line in raw.splitlines() if clean(line)).strip()
def restricted_body(text):
    return bool(re.search(r"all rights reserved|used (?:by|with) permission|reproduced with permission|not (?:be )?(?:reproduced|republished|redistributed)|copyright\s*(?:©|\(c\)|\d{4})|版權所有|禁止(?:轉載|重製)",text,re.I))
def content_record(src,kind,text,url):
    if len(text.encode("utf8"))>500_000:return {"kind":"metadata_only","text":"","source_url":url,"policy":src.get("content_policy","metadata_only"),"policy_url":src.get("content_policy_url"),"status":"body_oversized"}
    return {"kind":kind,"text":text,"source_url":url,"policy":src.get("content_policy","metadata_only"),"policy_url":src.get("content_policy_url"),"status":"saved" if text else "metadata_only"}
def feed_content(src,item,url):
    mode=src.get("content_policy","metadata_only")
    if mode=="rss_intro" and publisher_host(url)=="cna.com.tw":
        text=body_text(item.findtext("description"))
        if text and not restricted_body(text):return content_record(src,"rss_intro",text,url)
    elif mode=="government_release" and body_allowed_url(src,url):
        full=body_text(item.findtext(CONTENT_NS));intro=body_text(item.findtext("description"))
        for kind,text in (("rss_body",full),("rss_intro",intro)):
            if text and not restricted_body(text):return content_record(src,kind,text,url)
    return content_record(src,"metadata_only","",url)
class ArticleMarkup(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True);self.ld=False;self.pre=False;self.json_parts=[];self.pre_parts=[];self.current=[]
    def handle_starttag(self,tag,attrs):
        if tag=="script" and dict(attrs).get("type","").lower()=="application/ld+json":self.ld=True;self.current=[]
        if tag=="pre":self.pre=True;self.current=[]
    def handle_endtag(self,tag):
        if tag=="script" and self.ld:self.json_parts.append("".join(self.current));self.ld=False;self.current=[]
        if tag=="pre" and self.pre:self.pre_parts.append("".join(self.current));self.pre=False;self.current=[]
    def handle_data(self,data):
        if self.ld or self.pre:self.current.append(data)
class VerifiedArticleText(HTMLParser):
    """Narrow text-only containers verified on DOE and NASA Science release pages."""
    def __init__(self,body_class):
        super().__init__(convert_charrefs=True);self.body_class=body_class;self.in_article=0;self.div_depth=0;self.skip=0;self.parts=[];self.found=False
    def handle_starttag(self,tag,attrs):
        if tag=="article":self.in_article+=1
        if self.div_depth and tag in ("figure","script","style","noscript"):self.skip+=1
        if tag=="div":
            if self.div_depth:self.div_depth+=1
            elif self.in_article and self.body_class in dict(attrs).get("class","").split():self.div_depth=1;self.found=True
        if self.div_depth and not self.skip and tag=="br":self.parts.append("\n")
    def handle_endtag(self,tag):
        if self.div_depth and tag in ("figure","script","style","noscript") and self.skip:self.skip-=1
        if self.div_depth and not self.skip and tag in ("p","li","h2","h3","h4","blockquote"):self.parts.append("\n")
        if tag=="div" and self.div_depth:
            self.div_depth-=1
            if self.div_depth==0:self.parts.append("\n")
        if tag=="article" and self.in_article:self.in_article-=1
    def handle_data(self,data):
        if self.div_depth and not self.skip:self.parts.append(data)
    def text(self):
        return "\n".join(clean(line) for line in "".join(self.parts).splitlines() if clean(line)).strip() if self.found else ""
def find_article_body(obj):
    if isinstance(obj,dict):
        if isinstance(obj.get("articleBody"),str) and obj["articleBody"].strip():return obj["articleBody"]
        for v in obj.values():
            if result:=find_article_body(v):return result
    if isinstance(obj,list):
        for v in obj:
            if result:=find_article_body(v):return result
    return None
def get_full_body(src,e,fetch=read_url):
    mode=src.get("content_policy","metadata_only")
    if mode not in ("government_document","government_release"):return e
    url=e.pop("_document_body_url",None) if mode=="government_document" else e["url"]
    if not body_allowed_url(src,url):
        e["content"]["fulltext_status"]="no_authorized_body_url";return e
    try:
        raw=(read_government_body(src,url) if fetch is read_url else fetch(url)).decode("utf-8-sig")
        p=ArticleMarkup();p.feed(raw)
        if mode=="government_document":
            text=("\n".join(p.pre_parts) if p.pre_parts else raw if not raw.lstrip().startswith("<") else "").strip()
            # A plain Federal Register rendition must identify the archived document, not a login or error message.
            expected=urllib.parse.urlsplit(url).path.rsplit("/",1)[-1].removesuffix(".htm")
            if not re.search(r"Federal Register|FR Doc\.",text,re.I) or expected not in text:text=""
        else:
            text=""
            for blob in p.json_parts:
                try:
                    if candidate:=find_article_body(json.loads(blob)):text=body_text(candidate);break
                except (ValueError,TypeError):continue
            if not text and src["id"] in ("doe","nasa"):
                parser=VerifiedArticleText("field--name-field-text" if src["id"]=="doe" else "entry-content");parser.feed(raw);candidate=parser.text()
                if len(candidate)>=100:text=candidate
        if not text:e["content"]["fulltext_status"]="body_not_verified";return e
        if restricted_body(text) or (mode=="government_release" and re.search(r"all rights reserved|reproduced with permission",raw,re.I)):
            e["content"]=content_record(src,"metadata_only","",e["url"]);e["content"]["fulltext_status"]="rights_restricted";return e
        if len(text.encode("utf8"))>500_000:e["content"]["fulltext_status"]="body_oversized";return e
        e["content"]=content_record(src,"full_text",text,url);e["content"]["fulltext_status"]="saved"
    except Exception as exc:
        e["content"]["fulltext_status"]="unavailable";e["content"]["fulltext_error"]=str(exc)[:160]
        if isinstance(exc,urllib.error.HTTPError) and exc.code in (403,429):e["content"]["fulltext_status"]="access_stop"
    return e
def content_public(c):
    if not c:return None
    return {**{k:v for k,v in c.items() if k!="text"},"preview":c.get("text",c.get("preview",""))[:400],"characters":len(c["text"]) if "text" in c else c.get("characters",0)}
def parse_rss(src,raw):
    root=ET.fromstring(raw); items=root.findall(".//item")
    if root.tag.split("}")[-1] not in ("rss","feed","RDF"):raise ValueError("not a feed")
    if not items and root.tag.split("}")[-1]!="rss":raise ValueError("unsupported XML")
    out=[]
    for i in items:
        try:
            p=i.find("source")
            # Targeted Google discovery queries still need source identity validation.
            if domain:=src.get("reference_publisher_domain"):
                host=publisher_host(p.attrib.get("url")) if p is not None else ""
                if host!=domain and not host.endswith("."+domain):continue
            e=event(src,i.findtext("title"),i.findtext("link"),i.findtext("pubDate") or i.findtext("{http://purl.org/dc/elements/1.1/}date"),p.text if p is not None else None,p.attrib.get("url") if p is not None else None)
            if e:
                e["content"]=feed_content(src,i,e["url"]);out.append(e)
        except (ValueError,TypeError):continue
    if items and not out:raise ValueError("no parseable items")
    return out
def parse_federal(src,raw):
    data=json.loads(raw); rows=data.get("results",[])
    if not isinstance(rows,list) or ("results" not in data and data.get("count")!=0):raise ValueError("invalid federal register response")
    out=[]
    for r in rows:
        try:
            names=", ".join(a.get("name","") for a in r.get("agencies",[]) if a.get("name"))
            e=event(src,r["title"],r["html_url"],r["publication_date"],names or src["name"],status=clean(r.get("type","正式公報")))
            if e:
                abstract=body_text(r.get("abstract")) if src.get("content_policy")=="government_document" else ""
                e["content"]=content_record(src,"rss_intro" if abstract and not restricted_body(abstract) else "metadata_only",abstract if abstract and not restricted_body(abstract) else "",e["url"])
                # GovInfo's HTML text rendition is derived only from the exact official PDF URL returned by the API.
                pdf=r.get("pdf_url","")
                if re.fullmatch(r"https://www\.govinfo\.gov/content/pkg/FR-\d{4}-\d{2}-\d{2}/pdf/\d{4}-\d+\.pdf",pdf):e["_document_body_url"]=pdf.replace("/pdf/","/html/").removesuffix(".pdf")+".htm"
                out.append(e)
        except (KeyError,ValueError,TypeError):continue
    if rows and not out:raise ValueError("no parseable documents")
    return out
def pub_day(e):return dt.date.fromisoformat(e["published_at"][:10])
def collect_source(src,now,fetch=read_url,lookback=14):
    try:
        url=src["url"]
        if src["kind"]=="federal":
            url+="&"+urllib.parse.urlencode({"conditions[publication_date][gte]":(now.date()-dt.timedelta(days=lookback)).isoformat()})
        raw=fetch(url)
        rows=parse_federal(src,raw) if src["kind"]=="federal" else parse_rss(src,raw)
        finish=dt.datetime.now(UTC) if fetch is read_url else now
        cutoff=now.date()-dt.timedelta(days=lookback)
        def valid(e):
            return cutoff<=pub_day(e)<=now.date()+dt.timedelta(days=1) and (e["precision"]=="date" or when(e["published_at"])<=finish+dt.timedelta(minutes=5))
        recent=[e for e in rows if valid(e)]
        for e in recent:e["observed_at"]=stamp(finish)
        cap=src.get("item_cap",50 if src["kind"]=="federal" else 100)
        raw_count=len(ET.fromstring(raw).findall(".//item")) if src.get("reference_publisher_domain") else len(rows)
        health={"id":src["id"],"status":"ok" if recent else "no_recent_items","checked_at":stamp(finish),"recent_count":len(recent),"feed_item_count":raw_count,"possibly_capped":raw_count>=cap,"latest_publication":max((e["published_at"] for e in recent),default=None),"earliest_publication":min((e["published_at"] for e in recent),default=None),"earliest_feed_publication":min((e["published_at"] for e in rows),default=None)}
        if src["kind"]=="federal":
            meta=json.loads(raw);available=meta.get("count")
            if isinstance(available,int) and available>=0:
                returned=len(meta.get("results",[]))
                health.update({"available_count":available,"returned_record_count":returned,"possibly_capped":available>returned or len(rows)>=cap})
        return health,recent
    except Exception as exc:
        return {"id":src["id"],"status":"unavailable","checked_at":stamp(dt.datetime.now(UTC) if fetch is read_url else now),"recent_count":None,"error":str(exc)[:180]},[]
def historical(e):
    seen=when(e["observed_at"])
    if e["precision"]=="timestamp":return seen-when(e["published_at"])>dt.timedelta(hours=48)
    return seen.astimezone(NY).date()-pub_day(e)>dt.timedelta(days=1)
def combine(observations):
    """Deduplicate identical normalized headlines and retain first observation and independent evidence."""
    result={}
    for obs in sorted(observations,key=lambda x:(x["observed_at"],{"official":0,"issuer":1,"aggregator":2}.get(x["trust"],3),x["source_id"])):
        key=obs["id"]
        if key not in result:
            result[key]={**{k:v for k,v in obs.items() if k!="content" and not k.startswith("_")},"first_seen_at":obs["observed_at"],"historical_discovery":historical(obs),"evidence":[],"tickers":[],"ticker_observations":{}}
        item=result[key]
        if not any(v["source_id"]==obs["source_id"] and v["url"]==obs["url"] for v in item["evidence"]):
            evidence={k:obs[k] for k in ("source_id","publisher","publisher_url","url","published_at","precision","trust","status","observed_at")}
            if obs.get("content"):evidence["content"]=content_public(obs["content"])
            item["evidence"].append(evidence)
        for ticker in obs.get("tickers",[]):
            item["ticker_observations"].setdefault(ticker,{"observed_at":obs["observed_at"],"source_id":obs["source_id"],"historical_discovery":historical(obs)})
        item["tickers"]=sorted(item["ticker_observations"])
    return result
def market_term_match(text,term):
    # Latin aliases match whole tokens; CJK terms can appear without spaces.
    if term.isascii():
        return bool(re.search(r"(?<![A-Za-z0-9])"+re.escape(term)+r"(?![A-Za-z0-9])",text,re.I))
    return term.casefold() in text.casefold()
def market_tags(event,cfg):
    """Independent multi-label research tags; no evidence means no tag."""
    rules=cfg.get("market_tags",{})
    parts=[event.get("title","")]
    parts.extend(v.get("content",{}).get("preview","") for v in event.get("evidence",[]) if v.get("content"))
    text=" ".join(parts)
    tickers=set(event.get("tickers",[]))
    tags=set()
    if tickers:tags.add("us") # existing ticker mappings are explicitly US exchange/issuer-based
    if tickers.intersection(rules.get("dual_us_tickers",[])) or any(market_term_match(text,x) for x in rules.get("dual_terms",[])):tags.update(("tw","us"))
    for market in ("tw","us"):
        if any(market_term_match(text,x) for x in rules.get(market,{}).get("terms",[])):tags.add(market)
    if re.search(r"(?:美國(?:國會|會)?|川普|特朗普|美中|美晶片).{0,24}(?:晶片|芯片|半導體|出口|關稅|貿易).{0,16}(?:管制|禁令|限制|封鎖|法案|關稅|休戰|休兵)",text,re.I) or re.search(r"\b(?:U\.S\.|US|United States|Trump)\b.{0,45}\b(?:tariffs?|export controls?|chip restrictions?|sanctions?)\b",text,re.I):tags.add("us")
    if re.search(r"\b(?:TWSE|TPE)\s*:\s*\d{4}(?:[A-Z])?\b",text,re.I) or re.search(r"(?<!\d)\d{4}\.TW(?:O)?\b",text,re.I):tags.add("tw")
    return [market for market in ("tw","us") if market in tags]
def tag_market_counts(events):
    return {"tw":sum("tw" in e.get("market_tags",[]) for e in events),"us":sum("us" in e.get("market_tags",[]) for e in events),"both":sum(set(e.get("market_tags",[]))=={"tw","us"} for e in events)}
def topic_ids(title,cfg):
    low=title.casefold()
    return [x["id"] for x in cfg["themes"] if any(k.casefold() in low for k in x["keywords"])] or ["unclassified"]
def parse_price(raw,ticker,now):
    j=json.loads(raw)["chart"]["result"][0]
    if j["meta"]["symbol"]!=ticker or j["meta"].get("currency")!="USD":raise ValueError("quote identity/currency mismatch")
    q=j["indicators"]["quote"][0]; dates={}
    local=now.astimezone(NY)
    for i,ts in enumerate(j["timestamp"]):
        d=dt.datetime.fromtimestamp(ts,NY).date()
        if d>local.date() or (d==local.date() and local.time()<dt.time(16,15)):continue
        vals=[q[k][i] for k in ("open","high","low","close","volume")]
        if any(not isinstance(v,(int,float)) or v<=0 for v in vals):continue
        o,h,l,c,v=vals
        if h<max(o,c) or l>min(o,c):continue
        dates[d.isoformat()]={"open":o,"high":h,"low":l,"close":c,"volume":v}
    if len(dates)<21:raise ValueError("insufficient complete daily quotes")
    return dict(sorted(dates.items()))
def quote(t,now,fetch=read_url):
    try:return t,parse_price(fetch("https://query1.finance.yahoo.com/v8/finance/chart/"+urllib.parse.quote(t,safe="")+"?range=3mo&interval=1d"),t,now),None
    except Exception as exc:return t,None,str(exc)[:140]
def price_metrics(bars,asof,calendar=None):
    days=[d for d in sorted(calendar if calendar is not None else bars) if d<=asof]
    if len(days)>=21 and any(d not in bars for d in days[-21:]):return None
    if len(days)<21 or days[-1]!=asof:return None
    prior=[bars[x] for x in days[-21:-1]]; x=bars[asof]
    avg=statistics.mean(v["volume"] for v in prior)
    ma5=statistics.mean(bars[d]["close"] for d in days[-5:])
    return {"close":x["close"],"return_pct":round((x["close"]/prior[-1]["close"]-1)*100,2),"ma5":round(ma5,4),"above_ma5":x["close"]>ma5,"red":x["close"]>x["open"],"volume_ratio":round(x["volume"]/avg,2),"volume":x["volume"]}
def group_metrics(cfg,prices,asof,events):
    out=[]
    for group in cfg["themes"]:
        symbols=group.get("tickers",[])
        members=[{"ticker":t,**m} for t in symbols if (m:=price_metrics(prices.get(t,{}),asof,prices.get("SPY",{})))] if asof else []
        n=len(members); breadth=sum(x["return_pct"]>0 for x in members); ma=sum(x["above_ma5"] for x in members); strong=sum(x["red"] and x["volume_ratio"]>=1.5 for x in members)
        news=[x for x in events if group["id"] in x["themes"]]
        enough=bool(symbols) and n>=max(2,len(symbols)*.7)
        level="資料不足"
        if enough:
            level="起漲確認（待回測）" if ma/n>=.7 and strong>=3 and news else "初步轉強（待回測）" if breadth/n>=.6 and ma/n>=.5 and news else "僅有事件／觀察" if news else "量價觀察"
        elif group.get("risk_only"):level="風險事件觀察（非買賣訊號）"
        elif not symbols:level="尚未建立股池"
        out.append({"id":group["id"],"name":group["name"],**({"risk_only":True} if group.get("risk_only") else {}),"event_count":len(news),"coverage":n,"expected":len(symbols),"rising":breadth if enough else None,"above_ma5":ma if enough else None,"red_expansion":strong if enough else None,"level":level,"members":members})
    return out
def evaluate_event(e,prices,asof):
    """Prospective research only, never credit pre-discovery publication."""
    if not asof:return []
    benchmark=prices.get("SPY",{})
    out=[]
    for ticker in e["tickers"]:
        mapped=e.get("ticker_observations",{}).get(ticker) or {"observed_at":e["first_seen_at"],"source_id":e["source_id"],"historical_discovery":e["historical_discovery"]}
        if mapped["historical_discovery"]:continue
        # Conservative next US session after this specific ticker was actually linked.
        start=when(mapped["observed_at"]).astimezone(NY).date().isoformat()
        days=[d for d in sorted(benchmark) if start<d<=asof]
        if len(days)<5:continue
        days=days[:5]
        b=prices.get(ticker,{})
        if not all(d in b for d in days):continue
        if any(abs(b[d]["open"]/b[days[i-1]]["close"]-1)>.30 for i,d in enumerate(days) if i):continue
        returns=(b[days[2]]["close"]/b[days[0]]["open"]-1)*100
        # All five sessions must be scoreable, including each session's 20-day
        # warmup. Missing warmup is pending, not a permanently archived miss.
        metrics=[price_metrics(b,d,benchmark) for d in days]
        if any(m is None for m in metrics):continue
        hits=[i+1 for i,m in enumerate(metrics) if m["return_pct"]>=5 and m["above_ma5"]]
        out.append({"id":e["id"]+":"+ticker,"event_id":e["id"],"source_id":mapped["source_id"],"ticker":ticker,"entry_day":days[0],"exit_day":days[2],"mature_day":days[4],"return_3d_pct":round(returns,3),"first_5pct_ma5_session":hits[0] if hits else None,"method":"next_full_session_open_to_third_close; no fees"})
    return out
def scorecard(cfg,events,outcomes):
    scores=[]
    for src in cfg["sources"]:
        obs=[x for x in events if x["source_id"]==src["id"]]
        o=[x for x in outcomes if x["source_id"]==src["id"]]
        hits=[x["first_5pct_ma5_session"] for x in o if x["first_5pct_ma5_session"] is not None]
        scores.append({"id":src["id"],"observed":len(obs),"historical_discovery":sum(x["historical_discovery"] for x in obs),"direct_ticker_events":sum(any(m["source_id"]==src["id"] and not m["historical_discovery"] for m in x.get("ticker_observations",{}).values()) for x in events),"matured_event_tickers":len(o),"hit_count":len(hits) if o else None,"no_hit":len(o)-len(hits) if o else None,"mean_lead_sessions":round(statistics.mean(hits),2) if hits else None,"mean_3d_pct":round(statistics.mean(x["return_3d_pct"] for x in o),2) if o else None})
    return scores
def write_json(path,data):
    path.parent.mkdir(parents=True,exist_ok=True); temp=path.with_suffix(".tmp")
    temp.write_text(json.dumps(data,ensure_ascii=False,separators=(",",":"))+"\n",encoding="utf8");temp.replace(path)
def cached_market(cfg,prior,group_events):
    """Reuse the latest recorded completed-session snapshot, never refresh quotes in news mode."""
    previous=max((a for a in prior if a.get("price_date") and a.get("price_coverage")),
                 key=lambda a:a.get("price_checked_at") or a.get("checked_at",""),default=None)
    if previous is None:
        return None,{"expected":0,"valid_on_date":0,"errors":{},"stale_or_missing_date":{}},group_metrics(cfg,{},None,group_events),None
    old_groups={g["id"]:g for g in previous.get("groups",[])}
    empty_groups={g["id"]:g for g in group_metrics(cfg,{},None,group_events)}
    groups=[]
    for theme in cfg["themes"]:
        gid=theme["id"]; group=old_groups.get(gid)
        symbols=theme.get("tickers",[])
        if group is None or group.get("expected")!=len(symbols) or any(m["ticker"] not in symbols for m in group.get("members",[])):
            group=empty_groups[gid]
        # A newly reported event cannot retrospectively confirm a prior day's price action.
        groups.append({**group,"name":theme["name"],"event_count":empty_groups[gid]["event_count"]})
    return previous["price_date"],previous["price_coverage"],groups,previous.get("price_checked_at") or previous.get("checked_at")


def run(cfg,prior,now,fetch=read_url,mode="full"):
    if mode not in ("full","news"):raise ValueError("invalid collection mode")
    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as ex:
        fetched=list(ex.map(lambda s:collect_source(s,now,fetch,cfg["lookback_days"]),cfg["sources"]))
    health=[x[0] for x in fetched]
    before=[e for a in prior for e in a.get("observations",[])]
    known={(e["id"],e["source_id"],e["url"]) for e in before}
    new=[]
    for _,rows in fetched:
        for e in rows:
            key=(e["id"],e["source_id"],e["url"])
            if key not in known:known.add(key);new.append(e)
    # Fetch body only for newly observed official items, with bounded concurrent requests.
    source_map={s["id"]:s for s in cfg["sources"]}
    today=now.astimezone(TAIPEI).strftime("%Y%m%d")
    access_stopped=set()
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:
        for start in range(0,len(new),4):
            batch=new[start:start+4]
            eligible=[e for e in batch if e["source_id"] not in access_stopped]
            for e in batch:
                if e["source_id"] in access_stopped:e["content"]["fulltext_status"]="access_stop"
            for e in ex.map(lambda e:get_full_body(source_map[e["source_id"]],e,fetch),eligible):
                if e.get("content",{}).get("fulltext_status")=="access_stop":access_stopped.add(e["source_id"])
    for e in new:
        e.pop("_document_body_url",None)
        if "content" in e:e["content"].update({"archive_date":today,"retrieved_at":stamp(now) if fetch is not read_url else stamp(dt.datetime.now(UTC))})
    events=combine(before+new)
    for e in events.values():
        e["themes"]=topic_ids(e["title"],cfg);e["market_tags"]=market_tags(e,cfg)
    cutoff=now-dt.timedelta(days=cfg["publish_days"])
    recent=sorted([e for e in events.values() if when(e["first_seen_at"])>=cutoff],key=lambda e:(e["published_at"],e["first_seen_at"]),reverse=True)
    previous_outcomes={o["id"]:o for a in prior for o in a.get("outcomes",[])}
    fresh_outcomes=[]
    group_events=[x for x in recent if now-when(x["first_seen_at"])<=dt.timedelta(days=3) and not x["historical_discovery"]]
    if mode=="full":
        fixed=list(dict.fromkeys(["SPY"]+[t for x in cfg["themes"] for t in x["tickers"]]))
        # Explicit ticker mentions expand the coverage dynamically; no guesses from company names.
        discovered=list(dict.fromkeys(t for e in recent if not e["historical_discovery"] for t in e["tickers"] if re.fullmatch(r"[A-Z]{1,5}",t)))
        symbols=list(dict.fromkeys(fixed+discovered))[:cfg["max_price_symbols"]]
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:
            quote_results=list(ex.map(lambda t:quote(t,now,fetch),symbols))
        prices={t:b for t,b,err in quote_results if b}
        price_errors={t:err for t,b,err in quote_results if err}
        asof=max(prices.get("SPY",{}),default=None)
        if asof and (now.astimezone(NY).date()-dt.date.fromisoformat(asof)).days>5:asof=None
        for e in recent:
            for o in evaluate_event(e,prices,asof):
                if o["id"] not in previous_outcomes:previous_outcomes[o["id"]]=o;fresh_outcomes.append(o)
        groups=group_metrics(cfg,prices,asof,group_events)
        coverage={"expected":len(symbols),"valid_on_date":sum(asof in b for b in prices.values()) if asof else 0,"errors":price_errors,"stale_or_missing_date":{t:max(b,default=None) for t,b in prices.items() if asof not in b}}
        price_checked_at=stamp(now)
    else:
        asof,coverage,groups,price_checked_at=cached_market(cfg,prior,group_events)
    publishers={}
    discovery_sources={s["id"] for s in cfg["sources"] if s.get("discover_publishers",True)}
    verified_publisher_hosts={h for s in cfg["sources"] if (h:=publisher_host(s.get("publisher_url")))}
    for e in recent:
        for ev in e["evidence"]:
            host=publisher_host(ev.get("publisher_url"))
            if ev["trust"]=="aggregator" and ev["source_id"] in discovery_sources and host not in verified_publisher_hosts:
                k=ev["publisher"]; item=publishers.setdefault(k,{"name":k,"url":ev["publisher_url"],"mentions":0})
                item["mentions"]+=1
    today=now.astimezone(TAIPEI).strftime("%Y%m%d")
    daily={"schema_version":1,"date":today,"checked_at":stamp(now),"health":health,"observations":new,"content_counts":content_counts(new),"collection_mode":mode,"price_checked_at":price_checked_at,"price_date":asof,"price_coverage":coverage,"groups":groups,"outcomes":fresh_outcomes}
    payload={"schema_version":1,"checked_at":stamp(now),"collection_mode":mode,"price_checked_at":price_checked_at,"price_date":asof,"price_coverage":daily["price_coverage"],"total_events":len(events),"recent_event_count":len(recent),"new_observations":len(new),"new_content_counts":daily["content_counts"],"source_health":health,"sources":cfg["sources"],"candidates":cfg["candidates"],"publisher_candidates":sorted(publishers.values(),key=lambda x:(-x["mentions"],x["name"]))[:40],"themes":groups,"events":recent[:cfg["max_public_events"]],"market_counts":tag_market_counts(recent[:cfg["max_public_events"]]),"scores":scorecard(cfg,list(events.values()),list(previous_outcomes.values())),"case_notes":cfg["case_notes"]}
    # Presentation-layer candidates only; original archive and outcomes remain untouched.
    payload["event_clusters"]=cluster_events(payload["events"])
    payload["cluster_scope"]={"headline_count":len(payload["events"]),"candidate_group_count":len(payload["event_clusters"]),"within_public_snapshot":True}
    payload["reference_publishers"]=cfg.get("reference_publishers",[])
    payload["reference_publishers_metadata"]=cfg.get("reference_publishers_metadata",{})
    return daily,payload
def content_counts(observations):
    return {kind:sum(e.get("content",{}).get("kind","metadata_only")==kind for e in observations) for kind in ("full_text","rss_body","rss_intro","metadata_only")}
def history_metadata(path):
    data=json.loads(path.read_text(encoding="utf8"))
    for e in data.get("observations",[]):
        if e.get("content"):e["content"]=content_public(e["content"])
    return data
def main():
    p=argparse.ArgumentParser();p.add_argument("--emit",action="store_true",help="collect, print daily and public output without writing");p.add_argument("--mode",choices=("full","news"),default="full",help="news only, or news and completed-session prices/outcomes");args=p.parse_args()
    config=json.loads((ROOT/"config/market-theme-sources.json").read_text(encoding="utf8"))
    archive=ROOT/"data_theme_radar/daily"; prior=[history_metadata(p) for p in sorted(archive.glob("*.json"))]
    daily,payload=run(config,prior,dt.datetime.now(UTC),mode=args.mode)
    if args.emit:print(json.dumps({"daily":daily,"payload":payload},ensure_ascii=False,separators=(",",":")));return
    if all(h["status"]=="unavailable" for h in daily["health"]):raise SystemExit("all sources unavailable; retained previous archive")
    target=archive/(daily["date"]+".json")
    if target.exists():
        old=json.loads(target.read_text(encoding="utf8"))
        # Meaningful coverage changes must be saved even when no new title appears.
        old_status={x["id"]:{k:v for k,v in x.items() if k!="checked_at"} for x in old.get("health",[])};new_status={x["id"]:{k:v for k,v in x.items() if k!="checked_at"} for x in daily["health"]}
        public_file=ROOT/"public/market-theme-radar-data.json"
        if not daily["observations"] and not daily["outcomes"] and old_status==new_status and old.get("price_date")==daily["price_date"] and old.get("price_coverage")==daily["price_coverage"] and old.get("groups")==daily["groups"] and public_file.exists() and json.loads(public_file.read_text(encoding="utf8")).get("event_clusters") is not None and json.loads(public_file.read_text(encoding="utf8")).get("reference_publishers")==payload["reference_publishers"] and "price_checked_at" in old and (args.mode=="news" or old.get("collection_mode")=="full"):
            print(json.dumps({"date":daily["date"],"mode":args.mode,"status":"UNCHANGED","new_observations":0,"sources_ready":sum(x["status"]=="ok" for x in daily["health"]),"sources_total":len(daily["health"]),"price_date":daily["price_date"],"checked_at":daily["checked_at"],"retained_checkpoint_at":old["checked_at"]},ensure_ascii=False));return
        daily["observations"]=old.get("observations",[])+daily["observations"];daily["content_counts"]=content_counts(daily["observations"]);daily["outcomes"]=old.get("outcomes",[])+daily["outcomes"]
    write_json(target,daily);write_json(ROOT/"public/market-theme-radar-data.json",payload)
    print(json.dumps({"date":daily["date"],"mode":args.mode,"status":"UPDATED","checked_at":daily["checked_at"],"price_checked_at":daily["price_checked_at"],"sources_total":len(daily["health"]),"new_observations":payload["new_observations"],"daily_observations":len(daily["observations"]),"sources_ready":sum(x["status"]=="ok" for x in daily["health"]),"price_date":daily["price_date"]},ensure_ascii=False))
if __name__=="__main__":main()
