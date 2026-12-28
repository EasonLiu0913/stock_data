"""Conservative, deterministic headline event grouping for the public radar.

Clustering is a candidate display layer, not a truth or independent-source
estimator. Do not use it to replace original events, first observations, or
historical outcomes. No articles are fetched and no prices enter matching.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import re
import unicodedata
from urllib.parse import urlsplit

ALGORITHM_VERSION = "headline-cluster-v1"
WINDOW = dt.timedelta(hours=36)

# Small, deliberately explicit vocabulary for bilingual anchors. Unknown
# translations are not guessed. The lexical rule covers monolingual headlines.
ACTORS = {
    "us": ("united states", "u.s.", "us", "美國", "美国"),
    "china": ("china", "chinese", "中國", "中国", "北京"),
    "taiwan": ("taiwan", "台灣", "臺灣", "台湾"),
    "japan": ("japan", "japanese", "日本"),
    "korea": ("south korea", "korean", "韓國", "韩国", "南韓"),
    "eu": ("european union", "eu", "歐盟", "欧盟"),
    "cuba": ("cuba", "cuban", "古巴"),
    "russia": ("russia", "russian", "俄羅斯", "俄罗斯"),
    "trump": ("trump", "川普", "特朗普"),
    "fda": ("fda", "食品藥物管理局", "食品药品监督管理局", "食藥署"),
    "fed": ("federal reserve", "fed", "聯準會", "美聯儲", "美联储"),
    "tsmc": ("tsmc", "taiwan semiconductor", "台積電", "台积电"),
    "nvidia": ("nvidia", "輝達", "英偉達", "英伟达"),
    "intel": ("intel", "英特爾", "英特尔"),
    "micron": ("micron", "美光"),
    "samsung": ("samsung", "三星"),
    "sk_hynix": ("sk hynix", "sk海力士", "sk 海力士"),
    "foxconn": ("foxconn", "鴻海", "鸿海"),
    "mp_materials": ("mp materials", "mp materials corp"),
}
OBJECTS = {
    "export_control": ("export control", "export controls", "export restrictions", "出口管制", "出口限制"),
    "chip_bill": ("chip bill", "chip export control bill", "chip legislation", "晶片法案", "芯片法案"),
    "rare_earth": ("rare earth", "rare-earth", "稀土"),
    "trade_truce": ("trade truce", "tariff truce", "trade ceasefire", "貿易休戰", "關稅休兵", "关税休兵"),
    "clinical_trial": ("clinical trial", "臨床試驗", "临床试验"),
    "drug_application": ("drug application", "new drug application", "新藥申請", "新药申请"),
    "interest_rates": ("interest rate", "interest rates", "rate cut", "rate hike", "利率", "降息", "升息"),
    "buyback": ("share buyback", "stock buyback", "share repurchase", "庫藏股", "股份回購", "股票回購"),
    "earnings": ("earnings", "quarterly results", "財報", "财报", "季度業績", "季度业绩"),
    "fab": ("semiconductor fab", "chip plant", "wafer fab", "晶圓廠", "晶圆厂"),
    "factory": ("factory", "plant", "工廠", "工厂", "廠房"),
    "contract": ("contract", "supply agreement", "supply deal", "合約", "合同", "供應協議"),
    "acquisition": ("acquisition", "merger", "併購", "并购", "收購", "收购"),
}
# Distinguish contradictory status and successive stages, even when almost
# every other word is identical. Order reflects explicit, specific phases.
PHASE_PATTERNS = [
    ("denial", r"\b(?:denies?|denied|refutes?|refuted|debunks?|false claim|not true|rejects? report)\b|否認|否认|闢謠|辟谣|澄清|駁斥|驳斥|不實"),
    ("proposal", r"\b(?:considers?|considering|may|might|could|plans? to|proposes?|proposal|mulls?|weighs?|rumou?rs?|reportedly|potential|threatens?|warns?|warning|fears?|talks? to)\b|考慮|考虑|擬|拟|傳聞|传闻|傳出|传出|可能|恐將|恐将|疑似|預警|警告|研議|洽談"),
    ("forecast", r"\b(?:forecast|outlook|expects?|expected|projected|prediction|predicts?|price target)\b|預估|预估|預測|预测|展望|看好|目標價|目标价|預期"),
    ("cancellation", r"\b(?:cancels?|cancelled|canceled|terminates?|withdraws?|suspends?|vetoes?|vetoed|abandons?)\b|取消|終止|终止|撤回|暫停|暂停|否決|否决"),
    ("application", r"\b(?:applies? for|files? for|filed|submits? application|seeks? approval)\b|提出申請|提出申请|申請上市|申请上市|送件"),
    ("approval", r"\b(?:approves?|approved|approval|authorizes?|authorized|clears?|cleared)\b|核准|批准|通過|通过|取得許可|取得许可"),
    ("start_construction", r"\b(?:breaks? ground|begins? construction|starts? construction)\b|動工|动工|開工|开工"),
    ("trial_start", r"\b(?:start(?:s|ed)?|begin(?:s)?|began|initiate(?:s|d)?|launch(?:es|ed)?)\s+(?:a\s+)?(?:phase\s+[123ivx]+\s+)?clinical trial\b|啟動臨床試驗|启动临床试验|開始臨床試驗|开始临床试验|展開臨床試驗"),
    ("completion", r"\b(?:completes?|completed|completion|closes? acquisition|closed acquisition)\b|完成|完工|交割"),
    ("resumption", r"\b(?:resumes?|resumed|restarts?|reopened|reopens?)\b|恢復|恢复|重啟|重启|復工|复工"),
    ("production", r"\b(?:starts? production|begins? production|opens? factory|mass production|production begins)\b|量產|量产|投產|投产|正式營運|正式运营"),
    ("extension", r"\b(?:extends?|extended|extension|prolongs?|prolonged)\b|延長|延长|延期|展延"),
    ("agreement", r"\b(?:signs?|signed|inked|agrees?|agreed|strikes? a deal|wins? contract|wins? order)\b|簽署|签署|簽訂|签订|達成協議|达成协议|拿下訂單|獲得訂單|获得订单"),
    ("increase", r"\b(?:increases?|increased|raises?|raised|hikes?|hiked|surges?|rose|rises?|jumps?|higher)\b|上調|上调|調升|调升|調漲|调涨|提高|上漲|上涨|大漲|大涨|升息"),
    ("decrease", r"\b(?:decreases?|decreased|lowers?|lowered|cuts?|slashed|falls?|fell|drops?|lower)\b|下調|下调|調降|调降|調跌|调跌|下跌|大跌|降低|降息"),
    ("announcement", r"\b(?:announces?|announced|unveils?|reveals?|introduces?|launches?|launched|says?)\b|宣布|宣佈|公告|公布|公佈|推出"),
]
PHASES = [(name, re.compile(pattern, re.I)) for name, pattern in PHASE_PATTERNS]
# Directional words independently prevent contradictory outcomes within a
# particular phase (e.g. forecast increase versus forecast decrease).
UP = dict(PHASES)["increase"]
DOWN = dict(PHASES)["decrease"]
NEGATION = re.compile(r"\b(?:not|never|no longer|will not|won't|fails? to|failed to)\b|不再|尚未|並未|并未|未能|拒絕|拒绝|不會|不会|不簽|不签|未獲|未获", re.I)
STOP_WORDS = frozenset("a an the this that these those to of and for in on at by from about with is are as be was were has have had it its their they new latest breaking report reports reported news updates update today yesterday now after before amid over says said say according taiwan stock market investors".split())
# Nonsemantic editorial prefixes only; avoid dropping meaningful content.
EDITORIAL = re.compile(r"^(?:(?:breaking(?: news)?|report|update|factbox|analysis|exclusive)\s*[:：|–—-]\s*|【(?:即時新聞|即時|快訊|快报|重訊|重磅|新聞)】\s*)+", re.I)
EN_RE = re.compile(r"[a-z][a-z0-9]*", re.I)
HAN_RE = re.compile(r"[\u3400-\u9fff\uf900-\ufaff]+")
BILL = re.compile(r"\b(?:bill|legislation|legislative act|law)\b|法案|立法",re.I)
NO_SIGNATURE = re.compile(r"\b(?:(?:won't|will not|would not|does not|did not)\s+sign|refus(?:e|es|ed)\s+to\s+sign|declin(?:e|es|ed)\s+to\s+sign|without\s+(?:signing|(?:his|her|the)\s+signature))\b|拒簽|拒签|不簽署|不签署|不簽|不签|拒絕簽署|拒绝签署",re.I)
VETO = re.compile(r"\b(?:veto|vetoes|vetoed|vetoing)\b|否決|否决",re.I)
DENY_VETO = re.compile(r"\b(?:will not veto|won't veto|without (?:a )?veto|without vetoing|not veto)\b|不否決|不否决|不會否決|不会否决|無否決|无否决|沒有否決|没有否决",re.I)
POSITIVE_SIGN = re.compile(r"\b(?:(?:will|would|to) sign|signs|signed)\b|將簽署|将签署|已簽署|已签署",re.I)
NUMBER_RE = re.compile(r"(?<![a-z0-9])\d[\d,]*(?:\.\d+)?\s*(?:%|percent\b|billion\b|million\b|trillion\b|億|亿|兆|萬|万|元|美元|月|日|年)", re.I)
PUBLICATION_ALIASES = {
    "cna": ("中央通訊社", "中央社", "中央社 CNA", "CNA", "Central News Agency"),
    "udn": ("UDN", "聯合新聞網", "聯合報", "經濟日報", "udn.com", "www.udn.com"),
    "yahoo": ("Yahoo新聞", "Yahoo股市", "Yahoo Finance", "Yahoo奇摩", "Yahoo News", "Yahoo Taiwan"),
    "cmoney": ("CMoney", "CMoney投資網誌", "cmnews", "CMoney投資", "CMoney 投資網誌"),
    "biggo": ("BigGo Finance", "BigGo 财经", "BigGo 財經", "BigGo"),
    "chinatimes": ("工商時報", "中時新聞網", "中時電子報", "旺得富理財網"),
    "ltn": ("自由時報", "自由財經", "Liberty Times"),
    "cnyes": ("鉅亨", "鉅亨網", "Anue", "Anue 鉅亨"),
    "reuters": ("Reuters", "路透", "路透社", "路透新聞"),
    "ap": ("Associated Press", "AP News", "美聯社", "美联社"),
    "bloomberg": ("Bloomberg", "Bloomberg.com", "彭博", "彭博社"),
}
HOST_ALIASES = {
    "cna.com.tw": "cna", "udn.com": "udn", "yahoo.com": "yahoo",
    "cmoney.tw": "cmoney", "cmnews.com.tw": "cmoney", "biggo.com.tw": "biggo",
    "biggo.com": "biggo", "chinatimes.com": "chinatimes", "ctee.com.tw": "chinatimes",
    "ltn.com.tw": "ltn", "cnyes.com": "cnyes", "reuters.com": "reuters",
    "apnews.com": "ap", "bloomberg.com": "bloomberg",
}
GENERIC_HOSTS = {"google.com", "news.google.com", "google.com.tw", "news.google.com.tw", "feedburner.com"}
GENERIC_NAMES = {"", "unknown", "unknownsource", "google", "googlenews", "rss", "news", "未知", "不明", "新聞"}
def normalize(s):
    return re.sub(r"\s+", " ", unicodedata.normalize("NFKC", str(s or "")).casefold()).strip()

def key_text(s):
    return re.sub(r"[\W_]+", "", normalize(s))

NAME_ALIASES = {key_text(n): canonical for canonical, ns in PUBLICATION_ALIASES.items() for n in ns}

def host_of(url):
    try:
        return (urlsplit(url or "").hostname or "").casefold().removeprefix("www.")
    except (ValueError, TypeError):
        return ""

def _domain(host):
    shards = host.split(".")
    if len(shards) <= 2:
        return host
    suffix = ".".join(shards[-2:])
    return ".".join(shards[-3:]) if suffix in {"com.tw","co.uk","com.au","com.hk","co.jp","com.sg","co.kr","com.cn","co.in","com.br"} else suffix

def publication_key(ev):
    """Best effort attribution, not proof of genuinely independent reporting."""
    # Original publisher metadata, when explicitly available, outranks the
    # syndication host. Never infer an original publisher from arbitrary text.
    original = ev.get("original_publisher")
    name = str(original or ev.get("publisher") or "").strip()
    name_key = key_text(name)
    if name_key in NAME_ALIASES:
        return NAME_ALIASES[name_key], name
    host = host_of(ev.get("original_publisher_url") if original else ev.get("publisher_url"))
    if not host and not original:
        host = host_of(ev.get("url"))
    for suffix, canonical in HOST_ALIASES.items():
        if host == suffix or host.endswith("." + suffix):
            return canonical, name or canonical
    if host and host not in GENERIC_HOSTS and _domain(host) not in GENERIC_HOSTS:
        return "host:" + _domain(host), name or _domain(host)
    if name_key not in GENERIC_NAMES:
        return "name:" + name_key, name
    return None, name or "未知來源"

def _has_phrase(text, phrase):
    phrase = normalize(phrase)
    if phrase.isascii() and phrase[-1:].isalnum():
        return bool(re.search(r"(?<![a-z0-9])" + re.escape(phrase) + r"(?![a-z0-9])", text))
    return phrase in text

def anchors(text, vocabulary):
    return frozenset(k for k, phrases in vocabulary.items() if any(_has_phrase(text,p) for p in phrases))

def _stamp(raw):
    try:
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", raw or ""):
            return dt.datetime.combine(dt.date.fromisoformat(raw), dt.time(), dt.timezone.utc)
        result = dt.datetime.fromisoformat(str(raw).replace("Z","+00:00"))
        return result.astimezone(dt.timezone.utc) if result.tzinfo is not None else None
    except (TypeError, ValueError, OverflowError):
        return None

def _evidence(event):
    items = event.get("evidence")
    if isinstance(items,list) and items:
        return items
    return [event]

def explicit_stock_codes(event):
    """Explicit exchange-marked or company-parenthesized codes only.

    Bare four digit numerals (years etc.) are not stock IDs. Chinese company
    names alone and broad sector names are never assigned inferred tickers.
    """
    codes = {str(t).upper() for t in event.get("tickers",[]) if str(t).strip()}
    title = unicodedata.normalize("NFKC", str(event.get("title", "")))
    for code in re.findall(r"\b(?:TWSE|TPE)\s*:\s*(\d{4,6}[A-Z]?)\b",title,re.I):
        codes.add(code.upper()+".TW")
    for code in re.findall(r"(?<![\dA-Z])(\d{4,6}[A-Z]?\.(?:TW|TWO))\b",title,re.I):
        codes.add(code.upper())
    for code in re.findall(r"[\u3400-\u9fff]{2,}\s*\(\s*(\d{4}[A-Z]?)\s*\)",title):
        if not re.fullmatch(r"(?:19|20)\d{2}",code):
            codes.add(code.upper())  # market suffix unknown, retain literal
    for code in re.findall(r"\b(?:NASDAQ|NYSE(?: American)?|AMEX|NYSEARCA)\s*:\s*([A-Z]{1,5})\b",title):
        codes.add(code)
    return sorted(codes)

def _role_parties(title):
    """Guard differing named counterparties or named destinations.

    This is only a veto, not positive matching evidence. Unknown identities
    are never guessed. Proper-noun role matches are deliberately narrow.
    """
    roles={}
    title=unicodedata.normalize("NFKC",str(title or ""))
    for m in re.finditer(r"\b(with|from|to|in)\s+([A-Z][a-zA-Z0-9.-]*(?:\s+[A-Z][a-zA-Z0-9.-]*){0,2})\b",title):
        role,name=m.group(1),key_text(m.group(2))
        if name:
            roles.setdefault(role,set()).add(name)
    for m in re.finditer(r"(與|和|向|對)([\u3400-\u9fff]{1,12}(?:公司|銀行|集團|企業))",title):
        role={"與":"with","和":"with","向":"to","對":"to"}[m.group(1)]
        roles.setdefault(role,set()).add(key_text(m.group(2)))
    return roles

def _roles_conflict(a,b):
    for role in a.keys() & b.keys():
        if not any(x in y or y in x for x in a[role] for y in b[role]):
            return True
    return False

def _feature(event):
    text = EDITORIAL.sub("",normalize(event.get("title")))
    en = frozenset(t for t in EN_RE.findall(text) if len(t)>1 and t not in STOP_WORDS)
    # Contiguous Chinese bigrams are language-neutral and do not require a
    # third-party tokenizer/model. Avoid English+CJK alignment by coincidence.
    han = frozenset(x[i:i+2] for x in HAN_RE.findall(text) for i in range(len(x)-1))
    lang = "zh" if len(han) >= max(3,len(en)*2) else "en"
    phase = next((p for p, rx in PHASES if rx.search(text)),None)
    # Legal signature and veto are different decisions. Their paraphrases
    # may otherwise have almost identical words but opposite meaning.
    if BILL.search(text) and phase not in ("denial","proposal"):
        if VETO.search(text) and not DENY_VETO.search(text):
            phase="legal_veto"
        elif NO_SIGNATURE.search(text):
            phase="legal_no_signature"
        elif DENY_VETO.search(text):
            phase="legal_no_veto"
        elif POSITIVE_SIGN.search(text):
            phase="legal_sign"
    direction = frozenset(d for d,rx in (("up",UP),("down",DOWN)) if rx.search(text))
    # Numbers are used only as collision guards, not semantic equivalence.
    # Long dollar/percentage amounts in the same unit with different values
    # cannot be merged merely because surrounding stock names match.
    numbers = frozenset(re.sub(r"[\s,]+","",n).replace("percent","%") for n in NUMBER_RE.findall(text))
    published = _stamp(event.get("published_at"))
    seen = _stamp(event.get("first_seen_at") or event.get("observed_at"))
    actor_set=anchors(text,ACTORS)
    object_set=anchors(text,OBJECTS)
    # Canonical identity for export-control legislation is a specific legal
    # object, unlike the broad semiconductor topic. Any action still has
    # to match the same actor and stage.
    if BILL.search(text) and "export_control" in object_set:
        object_set=object_set|{"export_control_legislation"}
    # Recurring ranking lists can differ solely by market and numbered part.
    # Do not collapse those distinct reports despite high headline similarity.
    listing_scope=frozenset(tag for tag,pattern in (("twse",r"上市(?:個股|股票|公司)|\btwse\b"),("tpex",r"上櫃(?:個股|股票|公司)|\btpex\b")) if re.search(pattern,text))
    part=re.search(r"\(\s*([一二三四五六七八九十0-9]+)\s*\)\s*$|第([一二三四五六七八九十0-9]+)[篇部]",text)
    part_key=next((x for x in part.groups() if x),None) if part else None
    return {"id":event["id"],"text":text,"normalized":key_text(text),"en":en,"han":han,"lang":lang,"phase":phase,
            "direction":direction,"negative":bool(NEGATION.search(text)), "numbers":numbers,"listing_scope":listing_scope,"part":part_key,
            "actors":actor_set,"objects":object_set,"roles":_role_parties(event.get("title")),"codes":frozenset(explicit_stock_codes(event)),
            "published":published,"date_only":event.get("precision")=="date" or bool(re.fullmatch(r"\d{4}-\d{2}-\d{2}",str(event.get("published_at","")))),
            "seen":seen}

def _time_compatible(a,b):
    if not a["published"] or not b["published"] or not a["seen"] or not b["seen"]:
        return False
    if a["date_only"] or b["date_only"]:
        # A date-only record carries no usable intraday time. Keep candidate
        # grouping within same literal date; never assume midnight publication.
        if a["published"].date()!=b["published"].date():
            return False
    elif abs(a["published"]-b["published"])>WINDOW:
        return False
    if abs(a["seen"]-b["seen"])>dt.timedelta(days=7):
        return False
    return True

def _similarity(a,b):
    shared=len(a&b)
    if not shared:
        return 0,0.0,0.0
    return shared, shared/len(a|b), shared/min(len(a),len(b))

def _number_conflict(a,b):
    if not a or not b or a&b:
        return False
    # Non-overlapping quantities are ambiguous even if perhaps different
    # dimensions. Conservative false negatives preferred.
    return True

def _compatible(a,b):
    if not _time_compatible(a,b):
        return False
    if a["phase"] and b["phase"] and a["phase"]!=b["phase"]:
        return False
    if a["negative"]!=b["negative"] and not (a["phase"]==b["phase"]=="legal_no_signature"):
        return False
    if a["direction"] and b["direction"] and a["direction"].isdisjoint(b["direction"]):
        return False
    if a["listing_scope"] and b["listing_scope"] and a["listing_scope"].isdisjoint(b["listing_scope"]):
        return False
    if (a["part"] or b["part"]) and a["part"]!=b["part"]:
        return False
    if _number_conflict(a["numbers"],b["numbers"]):
        return False
    if a["codes"] and b["codes"] and a["codes"].isdisjoint(b["codes"]):
        return False
    if _roles_conflict(a["roles"],b["roles"]):
        return False
    if a["actors"] and b["actors"] and a["actors"].isdisjoint(b["actors"]):
        return False
    if a["objects"] and b["objects"] and a["objects"].isdisjoint(b["objects"]):
        return False
    # Exact normalized titles, including across midnight UTC, share a
    # candidate cluster unless stage/direction/time conflicts were detected.
    if a["normalized"] == b["normalized"] and len(a["normalized"])>=8:
        return True
    # For a distinctly named legal object and decision, paraphrases may omit
    # some words or countries. Require a shared named decision-maker or body
    # (not merely one country), exact legal phase and tight publication window.
    if (a["phase"]==b["phase"] and a["phase"] in {"legal_no_signature","legal_no_veto","legal_sign","legal_veto"}
            and "export_control_legislation" in a["objects"] & b["objects"]
            and bool(a["actors"] & b["actors"] & {"trump","eu"})
            and not (a["date_only"] or b["date_only"])
            and abs(a["published"]-b["published"])<=dt.timedelta(hours=18)):
        return True
    if a["lang"]==b["lang"]:
        v="han" if a["lang"]=="zh" else "en"
        common,jaccard,containment=_similarity(a[v],b[v])
        # High lexical overlap AND enough specific content. For date-only
        # sources stronger evidence is required.
        if a["date_only"] or b["date_only"]:
            return (common>=10 and jaccard>=.82) if v=="han" else (common>=6 and jaccard>=.82)
        if v=="han":
            return (common>=9 and jaccard>=.66 and containment>=.82) or (common>=15 and jaccard>=.59 and containment>=.9)
        return (common>=5 and jaccard>=.66 and containment>=.8) or (common>=8 and jaccard>=.57 and containment>=.9)
    # Bilingual candidates are deliberately rare: identical specific actor and
    # object sets, an explicit same stage, and one more corroborating anchor.
    # Never merge two reports merely for sharing a broad sector or one company.
    if a["date_only"] or b["date_only"] or a["phase"] is None or a["phase"] != b["phase"]:
        return False
    if not a["actors"] or a["actors"] != b["actors"] or not a["objects"] or a["objects"] != b["objects"]:
        return False
    if abs(a["published"]-b["published"])>dt.timedelta(hours=12):
        return False
    shared_numbers = bool(a["numbers"] & b["numbers"])
    shared_codes = bool(a["codes"] & b["codes"])
    return (len(a["actors"])>=2 and len(a["objects"])>=2) or (shared_codes and (len(a["actors"])>=2 or len(a["objects"])>=2 or shared_numbers)) or (len(a["actors"])>=2 and shared_numbers)

def _publication_info(members):
    entries=[]
    for event in members:
        for ev in _evidence(event):
            raw=ev.get("published_at",event.get("published_at"))
            parsed=_stamp(raw)
            if parsed is None:
                continue
            precision=ev.get("precision") or event.get("precision")
            date_only=precision=="date" or bool(re.fullmatch(r"\d{4}-\d{2}-\d{2}",str(raw)))
            canonical,name=publication_key(ev)
            entries.append((parsed,date_only,raw,canonical,name))
    if not entries:
        return {"first_published_at":None,"first_publication_precision":None,
                "first_published_publisher":None,"first_published_candidates":[],
                "first_publication_uncertain":True,"earliest_timestamped_publication":None}
    first_day=min(x[0].date() for x in entries)
    same_day=[x for x in entries if x[0].date()==first_day]
    earliest_precise=min((x[0] for x in entries if not x[1]),default=None)
    if any(x[1] for x in same_day):
        # A same-day date-only publisher may predate any timed source.
        # Expose date precision, never invent time or a winner.
        candidates=sorted({x[4] for x in same_day if x[3]})
        return {"first_published_at":first_day.isoformat(),"first_publication_precision":"date",
                "first_published_publisher":candidates[0] if len(candidates)==1 else None,
                "first_published_candidates":candidates,"first_publication_uncertain":True,
                "earliest_timestamped_publication":earliest_precise.isoformat().replace("+00:00","Z") if earliest_precise else None}
    earliest=min(x[0] for x in same_day)
    same_time=[x for x in same_day if x[0]==earliest]
    # Same publication group may have alias names: choose canonical group, not aliases.
    winners={}
    for _,_,_,canonical,name in same_time:
        if canonical:
            winners.setdefault(canonical,name)
    candidates=sorted(winners.values())
    return {"first_published_at":earliest.isoformat().replace("+00:00","Z"),"first_publication_precision":"timestamp",
            "first_published_publisher":candidates[0] if len(candidates)==1 else None,
            "first_published_candidates":candidates,"first_publication_uncertain":len(candidates)!=1,
            "earliest_timestamped_publication":earliest_precise.isoformat().replace("+00:00","Z") if earliest_precise else None}

def _summarize(members):
    members=sorted(members,key=lambda e:(_stamp(e.get("first_seen_at") or e.get("observed_at")) or dt.datetime.max.replace(tzinfo=dt.timezone.utc),str(e["id"])))
    anchor=members[0]
    groups={}
    evidence_count=0
    unknown_evidence_count=0
    for e in members:
        for ev in _evidence(e):
            evidence_count+=1
            key,name=publication_key(ev)
            if key is None:
                unknown_evidence_count+=1
                continue
            g=groups.setdefault(key,{"id":key,"name":name,"aliases":set(),"report_ids":set(),"evidence_keys":set()})
            if name:
                g["aliases"].add(name)
            g["report_ids"].add(e["id"])
            g["evidence_keys"].add((ev.get("source_id",""),ev.get("url","")))
    publishers=[{"id":g["id"],"name":g["name"],"aliases":sorted(g["aliases"]),"report_count":len(g["report_ids"]),"evidence_count":len(g["evidence_keys"])} for g in groups.values()]
    publishers.sort(key=lambda g:(-g["report_count"],g["id"]))
    codes=sorted({t for e in members for t in explicit_stock_codes(e)})
    company_names={"tsmc":"台積電 / TSMC","nvidia":"輝達 / NVIDIA","intel":"Intel","micron":"美光","samsung":"三星","sk_hynix":"SK 海力士","foxconn":"鴻海 / Foxconn","mp_materials":"MP Materials"}
    named_actors={key for e in members for key in anchors(normalize(e.get("title")),ACTORS)}
    company_mentions=sorted(name for key,name in company_names.items() if key in named_actors)

    times=[_stamp(e.get("first_seen_at") or e.get("observed_at")) for e in members]
    times.extend(_stamp(ev.get("observed_at")) for e in members for ev in _evidence(e))
    earliest=min((t for t in times if t is not None),default=None)
    return {
        "id":"ec-"+hashlib.sha256(str(anchor["id"]).encode()).hexdigest()[:20],
        "anchor_event_id":anchor["id"],"title":anchor.get("title",""),
        "member_event_ids":[e["id"] for e in members],"member_count":len(members),
        "publisher_count":len(publishers),"publishers":publishers,
        "evidence_count":evidence_count,"unknown_evidence_count":unknown_evidence_count,
        "first_seen_at":earliest.isoformat().replace("+00:00","Z") if earliest else None,
        **_publication_info(members),
        "tickers":codes,"company_mentions":company_mentions,"stock_code_semantics":"explicit mention / issuer attribution, not inferred impact",
        "themes":sorted({x for e in members for x in e.get("themes",[])}),
        "market_tags":sorted({x for e in members for x in e.get("market_tags",[])}),
        "confidence":"candidate" if len(members)>1 else "single",
        "historical_discovery":all(e.get("historical_discovery",False) for e in members),
        "algorithm":ALGORITHM_VERSION,
    }

def cluster_events(events):
    """Return event candidate groups (including singletons), retaining IDs.

    Process in actual first-observation order. A proposed member must match
    *all* existing members; a broad/ambiguous bridge cannot join two clusters.
    An event matching multiple clusters stays separate instead of arbitrarily
    fusing distinct stories. IDs depend on the first-observed anchor, not the
    latest or most popular headline. Original event evidence is not modified.
    """
    unique={}
    for e in events:
        if e.get("id") and e["id"] not in unique:
            unique[e["id"]]=e
    items=sorted(unique.values(),key=lambda e:(_stamp(e.get("first_seen_at") or e.get("observed_at")) or dt.datetime.max.replace(tzinfo=dt.timezone.utc),str(e["id"])))
    features={e["id"]:_feature(e) for e in items}
    clusters=[]
    # Index plausible candidates by publication date to bound comparisons
    # across a long archive; the exact window is checked in _compatible.
    date_index={}
    for e in items:
        f=features[e["id"]]
        possible=set()
        if f["published"] is not None:
            day=f["published"].date()
            for offset in range(-2,3):
                possible.update(date_index.get(day+dt.timedelta(days=offset),()))
        matches=[]
        for i in sorted(possible):
            if all(_compatible(f,features[old["id"]]) for old in clusters[i]):
                matches.append(i)
        if len(matches)==1:
            slot=matches[0]
            clusters[slot].append(e)
        else:
            slot=len(clusters)
            clusters.append([e])
        if f["published"] is not None:
            date_index.setdefault(f["published"].date(),set()).add(slot)
    result=[_summarize(m) for m in clusters]
    return sorted(result,key=lambda c:(c["first_published_at"] or "",c["first_seen_at"] or "",c["id"]),reverse=True)
