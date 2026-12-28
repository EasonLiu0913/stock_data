import datetime as dt, importlib.util, pathlib, unittest, json, subprocess, tempfile, sys, os, textwrap
from unittest.mock import patch
spec=importlib.util.spec_from_file_location("radar",pathlib.Path(__file__).resolve().parents[1]/"scripts/market_theme_radar.py")
r=importlib.util.module_from_spec(spec);spec.loader.exec_module(r)
class RadarTest(unittest.TestCase):
    def setUp(self):
        self.now=dt.datetime(2026,12,24,4,tzinfo=r.UTC)
        self.src={"id":"issuer","name":"Issuer","kind":"rss","trust":"issuer","url":"https://example.com/feed","tickers":["REA"]}
    def test_rss_dates_title_and_duplicate(self):
        raw=b'<rss><channel><item><title>Materials expansion</title><link>https://example.com/one</link><pubDate>Wed, 23 Dec 2026 10:00:00 -0500</pubDate></item><item><title>Materials expansion</title><link>https://example.com/two</link><pubDate>Tue, 22 Dec 2026 10:00:00 -0500</pubDate></item></channel></rss>'
        health,obs=r.collect_source(self.src,self.now,lambda _:raw)
        self.assertEqual(health["status"],"ok");self.assertEqual(len(obs),2);self.assertNotEqual(obs[0]["id"],obs[1]["id"])
        self.assertEqual(obs[0]["published_at"],"2026-12-23T15:00:00Z")
        later={**obs[0],"source_id":"news","trust":"aggregator","observed_at":"2026-12-24T05:00:00Z"}
        event=r.combine([later,*obs])[obs[0]["id"]]
        self.assertEqual(event["first_seen_at"],"2026-12-24T04:00:00Z");self.assertEqual(len(event["evidence"]),2);self.assertEqual(event["tickers"],["REA"])
    def test_later_ticker_link_cannot_backdate_research(self):
        raw={"id":"x","title":"Generic event","url":"https://example.com/x","source_id":"news","publisher":"News","publisher_url":None,"trust":"aggregator","published_at":"2026-12-23T12:00:00Z","precision":"timestamp","status":"report","observed_at":"2026-12-23T12:01:00Z","tickers":[]}
        late={**raw,"source_id":"issuer","trust":"issuer","observed_at":"2026-12-24T04:00:00Z","tickers":["REA"]}
        ev=r.combine([raw,late])["x"]
        self.assertEqual(ev["first_seen_at"],raw["observed_at"])
        self.assertEqual(ev["ticker_observations"]["REA"]["observed_at"],late["observed_at"])
        self.assertEqual(ev["ticker_observations"]["REA"]["source_id"],"issuer")
    def test_direct_news_attribution_and_source_cap(self):
        src={"id":"cna_finance","name":"中央通訊社（產經證券）","kind":"rss","trust":"aggregator","url":"https://example.com/rss","publisher":"中央通訊社","publisher_url":"https://www.cna.com.tw/","item_cap":2,"discover_publishers":False}
        raw=('<rss><channel>'+''.join(f'<item><title>News {i}</title><link>https://example.com/{i}</link><pubDate>Thu, 24 Dec 2026 11:00:00 +0800</pubDate><description>Do not archive article body</description></item>' for i in range(2))+'</channel></rss>').encode()
        health,obs=r.collect_source(src,self.now,lambda _:raw)
        self.assertEqual(health["recent_count"],2);self.assertTrue(health["possibly_capped"])
        self.assertEqual(r.publisher_host("https://www.cna.com.tw/news"),"cna.com.tw");self.assertEqual(r.publisher_host("https://[invalid"),"")
        self.assertTrue(all(x["publisher"]=="中央通訊社" and x["publisher_url"]=="https://www.cna.com.tw/" and x["trust"]=="aggregator" and "description" not in x for x in obs))
    def test_content_retention_rights_types_and_public_preview(self):
        src={**self.src,"id":"cna_finance","name":"中央通訊社","content_policy":"rss_intro","content_policy_url":"https://www.cna.com.tw/about/rss.aspx"}
        raw=b'<rss xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><item><title>Example</title><link>https://example.com/one</link><pubDate>Thu, 24 Dec 2026 11:00:00 +0800</pubDate><description>Original attribution and intro</description><content:encoded>Restricted whole article</content:encoded></item></channel></rss>'
        h,obs=r.collect_source(src,self.now,lambda _:raw.replace(b"https://example.com/one",b"https://www.cna.com.tw/news/one"))
        c=obs[0]["content"];self.assertEqual(c["kind"],"rss_intro");self.assertEqual(c["text"],"Original attribution and intro")
        event=r.combine(obs)[obs[0]["id"]]
        self.assertNotIn("content",event);self.assertNotIn("text",event["evidence"][0]["content"]);self.assertEqual(event["evidence"][0]["content"]["preview"],c["text"])
        self.assertEqual(r.content_public(r.content_public(c)),r.content_public(c))
        m=r.parse_rss({**src,"content_policy":"metadata_only"},raw)[0]["content"];self.assertEqual(m["kind"],"metadata_only");self.assertEqual(m["text"],"")
        gov={**self.src,"id":"fda","content_policy":"government_release","url":"https://www.fda.gov/rss"}
        e=r.parse_rss(gov,raw.replace(b"https://example.com/one",b"https://www.fda.gov/news/one"))[0]
        self.assertEqual(e["content"]["kind"],"rss_body")
        got=r.get_full_body(gov,e,lambda _:b'<html><script type="application/ld+json">{"articleBody":"Complete official government announcement."}</script></html>')
        self.assertEqual(got["content"]["kind"],"full_text");self.assertEqual(got["content"]["text"],"Complete official government announcement.")
        other=r.parse_rss(gov,raw)[0];self.assertEqual(other["content"]["kind"],"metadata_only");self.assertEqual(r.get_full_body(gov,other,lambda _:self.fail("out of scope"))["content"]["fulltext_status"],"no_authorized_body_url")
        restricted=r.get_full_body(gov,got,lambda _:b'<script type="application/ld+json">{"articleBody":"Private publisher. All rights reserved."}</script>')
        self.assertEqual(restricted["content"]["fulltext_status"],"rights_restricted");self.assertEqual(restricted["content"]["text"],"")
    def test_verified_official_article_text_container(self):
        src={**self.src,"id":"doe","content_policy":"government_release"}
        html='<article><div class="field--name-field-text"><p>'+('Original government text. '*6)+'</p><figure>Third-party photo caption</figure><p>Final official paragraph.</p></div><div>Excluded sidebar</div></article>'
        e={"url":"https://www.energy.gov/articles/example","content":r.content_record(src,"metadata_only","","https://www.energy.gov/articles/example")}
        res=r.get_full_body(src,e,lambda _:html.encode())
        self.assertEqual(res["content"]["kind"],"full_text");self.assertIn("Final official paragraph.",res["content"]["text"]);self.assertNotIn("Third-party photo caption",res["content"]["text"]);self.assertNotIn("Excluded sidebar",res["content"]["text"])
        self.assertFalse(r.body_allowed_url({"id":"nasa"},"https://science.nasa.gov/image-article/example/"))
    def test_federal_body_uses_exact_government_document(self):
        src={**self.src,"id":"federal_register","kind":"federal","content_policy":"government_document"}
        raw=json.dumps({"results":[{"title":"Example","html_url":"https://www.federalregister.gov/documents/example","pdf_url":"https://www.govinfo.gov/content/pkg/FR-2026-12-23/pdf/2026-12345.pdf","publication_date":"2026-12-23","abstract":"Official abstract","type":"Notice"}]}).encode()
        e=r.parse_federal(src,raw)[0]
        self.assertEqual(e["content"]["text"],"Official abstract")
        url=e["_document_body_url"]
        self.assertEqual(url,"https://www.govinfo.gov/content/pkg/FR-2026-12-23/html/2026-12345.htm")
        result=r.get_full_body(src,e,lambda u:b'<html><pre>Federal Register Volume 91. Official text. FR Doc. 2026-12345</pre></html>')
        self.assertEqual(result["content"]["kind"],"full_text");self.assertEqual(result["content"]["source_url"],url)
        self.assertNotIn("_document_body_url",result)
    def test_market_tags_independent_and_no_unknown_tag(self):
        cfg=json.loads((pathlib.Path(__file__).resolve().parents[1]/"config/market-theme-sources.json").read_text())
        for title,tickers,want in [
            ("台積電與輝達合作",[],["tw","us"]),
            ("NVIDIA suppliers in Taiwan supply chain",[],["tw","us"]),
            ("台股：台塑化營運消息",[],["tw"]),
            ("美國AI晶片出口管制再升級！法人示警台廠",[],["tw","us"]),
            ("Trump imposes tariffs on coal",[],["us"]),
            ("Microsoft announces new product",[],["us"]),
            ("FDA approves new policy",[],[]),
            ("中央社英文新聞",[],[]),
            ("Unrelated discussion",["MP"],["us"]),
            ("Issuer notice",["TSM"],["tw","us"]),
            ("TWSE:2330 announcement",[],["tw"]),
            ("NASDAQX is a generic token",[],[])
        ]:
            self.assertEqual(r.market_tags({"title":title,"tickers":tickers},cfg),want,title)
        e={"title":"供應鏈公告","tickers":[],"evidence":[{"content":{"preview":"涉及台灣供應鏈及 Nvidia"}}]}
        self.assertEqual(r.market_tags(e,cfg),["tw","us"])
        self.assertEqual(r.tag_market_counts([{"market_tags":["tw","us"]},{"market_tags":["tw"]},{"market_tags":[]}]),{"tw":2,"us":1,"both":1})
    def test_stale_and_invalid_source(self):
        health,obs=r.collect_source(self.src,self.now,lambda _:b"<html>login</html>")
        self.assertEqual(health["status"],"unavailable");self.assertEqual(obs,[])
        raw=b'<rss><channel><item><title>Old event</title><link>https://example.com/one</link><pubDate>Wed, 01 Jan 2020 10:00:00 -0500</pubDate></item></channel></rss>'
        h,o=r.collect_source(self.src,self.now,lambda _:raw);self.assertEqual(h["status"],"no_recent_items");self.assertEqual(o,[])
    def test_date_precision_and_past_event_no_credit(self):
        e=r.event(self.src,"Federal published","https://example.com/rule","2026-12-15")
        e["observed_at"]="2026-12-24T04:00:00Z"
        ev=r.combine([e])[e["id"]];self.assertTrue(ev["historical_discovery"]);self.assertEqual(ev["precision"],"date")
        self.assertEqual(r.evaluate_event(ev,{},"2026-12-23"),[])
    def test_group_coverage_and_no_missing_bar_fabrication(self):
        days=[(dt.date(2026,11,1)+dt.timedelta(days=i)).isoformat() for i in range(26)]
        bars={d:{"open":100+i,"high":104+i,"low":99+i,"close":102+i,"volume":1000} for i,d in enumerate(days)}
        last=days[-1]
        self.assertIsNone(r.price_metrics({k:v for k,v in bars.items() if k!=last},last,bars))
        self.assertIsNone(r.price_metrics({k:v for k,v in bars.items() if k!=days[-2]},last,bars))
        self.assertTrue(r.price_metrics(bars,last,bars)["above_ma5"])
        cfg={"themes":[{"id":"test","name":"Test","tickers":["X","Y","Z"]}]}
        g=r.group_metrics(cfg,{"SPY":bars,"X":bars},last,[{"themes":["test"]}])[0]
        self.assertEqual(g["level"],"資料不足");self.assertIsNone(g["rising"])
    def test_prospective_next_full_session_only(self):
        days=[(dt.date(2026,12,1)+dt.timedelta(days=i)).isoformat() for i in range(30)]
        b={d:{"open":100+i,"high":104+i,"low":99+i,"close":102+i,"volume":1000} for i,d in enumerate(days)}
        e={"id":"event","source_id":"issuer","first_seen_at":"2026-12-23T20:00:00Z","historical_discovery":False,"tickers":["X"]}
        self.assertEqual(r.evaluate_event(e,{"SPY":b,"X":b},"2026-12-26"),[])
        x=r.evaluate_event(e,{"SPY":b,"X":b},"2026-12-29")[0]
        self.assertEqual(x["entry_day"],"2026-12-24");self.assertEqual(x["exit_day"],"2026-12-26");self.assertEqual(x["mature_day"],"2026-12-28")
    def test_maturity_waits_for_full_warmup_then_replays(self):
        days=[(dt.date(2026,12,1)+dt.timedelta(days=i)).isoformat() for i in range(30)]
        b={d:{"open":100+i,"high":104+i,"low":99+i,"close":102+i,"volume":1000} for i,d in enumerate(days)}
        e={"id":"event","source_id":"issuer","first_seen_at":"2026-12-23T20:00:00Z","historical_discovery":False,"tickers":["X"]}
        missing={d:v for d,v in b.items() if d!=days[10]}
        self.assertTrue(all(d in missing for d in days[23:28]))
        pending=r.evaluate_event(e,{"SPY":b,"X":missing},"2026-12-29")
        self.assertEqual(pending,[])
        cfg={"sources":[{"id":"issuer"}]}
        self.assertIsNone(r.scorecard(cfg,[{"source_id":"issuer","historical_discovery":False}],pending)[0]["no_hit"])
        results=r.evaluate_event(e,{"SPY":b,"X":b},"2026-12-29")
        self.assertEqual(len(results),1);self.assertIsNone(results[0]["first_5pct_ma5_session"])
        self.assertEqual(r.scorecard(cfg,[{"source_id":"issuer","historical_discovery":False}],results)[0]["no_hit"],1)
        # Even a real hit cannot be frozen until all five sessions can be scored.
        hit={d:dict(v) for d,v in b.items()}
        hit[days[24]]["close"]=140;hit[days[24]]["high"]=141
        self.assertEqual(r.evaluate_event(e,{"SPY":b,"X":hit},"2026-12-29")[0]["first_5pct_ma5_session"],2)
        self.assertEqual(r.evaluate_event(e,{"SPY":b,"X":{d:v for d,v in hit.items() if d!=days[10]}},"2026-12-29"),[])
    def test_federal_coverage_separates_access_and_total(self):
        src={"id":"federal_register","name":"Federal Register","kind":"federal","trust":"official","url":"https://www.federalregister.gov/api/v1/documents.json?per_page=100","item_cap":100}
        raw=json.dumps({"count":75,"results":[{"title":"Rule","html_url":"https://www.federalregister.gov/documents/example","publication_date":"2026-12-21","type":"Notice"}]}).encode()
        h,obs=r.collect_source(src,self.now,lambda _:raw)
        self.assertEqual(h["status"],"ok")
        self.assertEqual(h["available_count"],75);self.assertEqual(h["returned_record_count"],1)
        self.assertTrue(h["possibly_capped"]);self.assertEqual(h["earliest_publication"],"2026-12-21")
    def test_new_government_rss_sources_and_allowed_hosts(self):
        for sid,domain in [("moea_news","www.moea.gov.tw"),("fed_press","www.federalreserve.gov")]:
            src={"id":sid,"name":"Official","kind":"rss","trust":"official","url":"https://"+domain+"/feed","content_policy":"government_release"}
            raw=('<rss><channel><item><title>Official notice</title><link>https://'+domain+'/notice</link><pubDate>Thu, 24 Dec 2026 01:00:00 GMT</pubDate><description>Official release introduction</description></item></channel></rss>').encode()
            health,obs=r.collect_source(src,self.now,lambda _:raw)
            self.assertEqual(health["status"],"ok")
            self.assertEqual(obs[0]["content"]["kind"],"rss_intro")
            self.assertEqual(obs[0]["published_at"],"2026-12-24T01:00:00Z")
            self.assertFalse(r.body_allowed_url(src,"https://example.com/notice"))
    def test_hourly_news_only_preserves_completed_market(self):
        cfg={"sources":[self.src],"themes":[{"id":"minerals","name":"Minerals","tickers":["REA","MP"],"keywords":["Materials"]}],"lookback_days":14,"publish_days":30,"max_public_events":500,"max_price_symbols":35,"candidates":[],"case_notes":[]}
        news=b'<rss><channel><item><title>Materials expansion</title><link>https://example.com/one</link><pubDate>Thu, 24 Dec 2026 03:00:00 GMT</pubDate></item></channel></rss>'
        member={"ticker":"REA","close":10,"return_pct":5,"above_ma5":True,"red":True,"volume_ratio":2}
        previous={"date":"20261223","checked_at":"2026-12-23T02:00:00Z","price_date":"2026-12-22","price_coverage":{"expected":3,"valid_on_date":2},"groups":[{"id":"minerals","name":"Minerals","event_count":0,"expected":2,"coverage":1,"rising":None,"above_ma5":None,"red_expansion":None,"level":"資料不足","members":[member]}],"observations":[],"outcomes":[]}
        def fetch(url):
            self.assertEqual(url,self.src["url"],"news mode must not call Yahoo")
            return news
        daily,payload=r.run(cfg,[previous],self.now,fetch,mode="news")
        self.assertEqual(daily["collection_mode"],"news")
        self.assertEqual(daily["price_checked_at"],previous["checked_at"])
        self.assertEqual(daily["price_date"],previous["price_date"])
        self.assertEqual(daily["price_coverage"],previous["price_coverage"])
        self.assertEqual(daily["groups"][0]["members"],[member])
        self.assertEqual(daily["groups"][0]["level"],"資料不足")
        self.assertEqual(daily["groups"][0]["event_count"],1)
        self.assertEqual(payload["new_observations"],1)
        self.assertEqual(daily["outcomes"],[])
        self.assertEqual(payload["events"][0]["first_seen_at"],r.stamp(self.now))
        later=self.now+dt.timedelta(hours=1)
        again,repeated=r.run(cfg,[previous,daily],later,fetch,mode="news")
        self.assertEqual(again["observations"],[])
        self.assertEqual(repeated["events"][0]["first_seen_at"],r.stamp(self.now))
        self.assertEqual(repeated["price_checked_at"],previous["checked_at"])
        fresh,p=r.run(cfg,[],self.now,fetch,mode="news")
        self.assertIsNone(fresh["price_date"]); self.assertIsNone(p["price_checked_at"])
        self.assertEqual(fresh["outcomes"],[])

    def test_hourly_checkpoint_append_and_noop(self):
        cfg={"sources":[self.src],"themes":[],"lookback_days":14,"publish_days":30,"max_public_events":500,"max_price_symbols":35,"candidates":[],"case_notes":[]}
        news=b'<rss><channel><item><title>Materials expansion</title><link>https://example.com/one</link><pubDate>Thu, 24 Dec 2026 03:00:00 GMT</pubDate></item></channel></rss>'
        later=b'<rss><channel><item><title>Second report</title><link>https://example.com/two</link><pubDate>Thu, 24 Dec 2026 04:30:00 GMT</pubDate></item></channel></rss>'
        responses=[news,later,later]
        with tempfile.TemporaryDirectory() as path:
            root=pathlib.Path(path);(root/"config").mkdir();(root/"config/market-theme-sources.json").write_text(json.dumps(cfg))
            target=root/"data_theme_radar/daily/20261224.json"
            for i,raw in enumerate(responses):
                moment=self.now+dt.timedelta(hours=i)
                original=r.run
                def collect(config,prior,_now,mode):
                    return original(config,prior,moment,lambda _:raw,mode)
                with patch.object(r,"ROOT",root),patch.object(r,"run",side_effect=collect),patch.object(sys,"argv",["radar","--mode","news"]):
                    r.main()
                saved=json.loads(target.read_text())
                if i==0:self.assertEqual(len(saved["observations"]),1)
                if i==1:
                    self.assertEqual(len(saved["observations"]),2);checkpoint=target.read_bytes();public_checkpoint=(root/"public/market-theme-radar-data.json").read_bytes()
                if i==2:
                    self.assertEqual(target.read_bytes(),checkpoint);self.assertEqual((root/"public/market-theme-radar-data.json").read_bytes(),public_checkpoint)
            self.assertEqual(saved["observations"][0]["observed_at"],r.stamp(self.now))
            self.assertEqual(saved["observations"][1]["observed_at"],r.stamp(self.now+dt.timedelta(hours=1)))

    def test_full_mode_still_refreshes_prices(self):
        cfg={"sources":[self.src],"themes":[{"id":"minerals","name":"Minerals","tickers":["REA","MP"],"keywords":["Materials"]}],"lookback_days":14,"publish_days":30,"max_public_events":500,"max_price_symbols":35,"candidates":[],"case_notes":[]}
        raw=b'<rss><channel><item><title>Materials expansion</title><link>https://example.com/one</link><pubDate>Thu, 24 Dec 2026 03:00:00 GMT</pubDate></item></channel></rss>'
        days=[(dt.date(2026,11,27)+dt.timedelta(days=i)).isoformat() for i in range(27)]
        bars={day:{"open":100+i,"high":104+i,"low":99+i,"close":102+i,"volume":1000} for i,day in enumerate(days)}
        with patch.object(r,"quote",side_effect=lambda t,now,fetch:(t,bars,None)) as quote:
            daily,payload=r.run(cfg,[],self.now,lambda _:raw,mode="full")
        self.assertEqual({call.args[0] for call in quote.call_args_list},{"SPY","REA","MP"})
        self.assertEqual(daily["price_date"],days[-1])
        self.assertEqual(daily["price_checked_at"],r.stamp(self.now))
        self.assertEqual(payload["price_coverage"]["valid_on_date"],3)
        self.assertEqual(daily["groups"][0]["coverage"],2)

    def test_schedule_mode_dispatch_contract(self):
        root=pathlib.Path(__file__).resolve().parents[1]
        workflow=(root/".github/workflows/collect-market-theme-radar.yml").read_text()
        self.assertIn("cron: '10 * * * *'",workflow)
        self.assertIn("cron: '40 22 * * *'",workflow)
        self.assertIn("needs.collect.outputs.mode == 'full'",workflow)
        mode_step=workflow.split("      - name: Select collection mode",1)[1].split("      - name:",1)[0]
        bash=textwrap.dedent(mode_step.split("        run: |\n",1)[1])
        with tempfile.TemporaryDirectory() as tmp:
            for event,cron,manual,expected in [
                ("schedule","10 * * * *","","news"),
                ("schedule","40 22 * * *","","full"),
                ("workflow_dispatch","","news","news"),
                ("workflow_dispatch","","full","full")]:
                output=pathlib.Path(tmp)/"output";output.unlink(missing_ok=True)
                subprocess.run(["bash","-c",bash],env={**os.environ,"EVENT_NAME":event,"EVENT_SCHEDULE":cron,"INPUT_MODE":manual,"GITHUB_OUTPUT":str(output)},check=True)
                self.assertEqual(output.read_text().strip(),"mode="+expected)

    def test_browser_selects_newest_valid_snapshot_with_fallback(self):
        root=pathlib.Path(__file__).resolve().parents[1]
        html=(root/"public/market-theme-radar.html").read_text()
        code=html.split("async function readRadar(url){",1)[1].split("newestRadar().then(init)",1)[0]
        js="""const assert=require('node:assert/strict'); let raw,local;
const payload=(date)=>({schema_version:1,checked_at:date,events:[],source_health:[],themes:[]});
global.fetch=async (url)=>{const value=url.startsWith('https:')?raw:local;if(value===null)throw Error('offline');return {ok:true,json:async()=>value};};
"""+"async function readRadar(url){"+code+"""
(async()=>{const a=payload('2026-12-28T04:00:00Z'), b=payload('2026-12-28T05:00:00Z');
raw=b;local=a;assert.equal(await newestRadar(),b);
raw=null;assert.equal(await newestRadar(),a);
raw={schema_version:99};assert.equal(await newestRadar(),a);
raw=a;local=b;assert.equal(await newestRadar(),b);
raw=null;local=null;await assert.rejects(newestRadar());
})().catch(e=>{console.error(e);process.exitCode=1});"""
        subprocess.run(["node","-e",js],check=True)

    def test_geopolitical_and_transport_feeds_are_observation_only(self):
        cfg=json.loads((pathlib.Path(__file__).resolve().parents[1]/"config/market-theme-sources.json").read_text())
        ids={"news_geo_en","news_geo_zh","news_transport_en","news_transport_zh","cna_world"}
        sources=[x for x in cfg["sources"] if x["id"] in ids]
        self.assertEqual({x["id"] for x in sources},ids)
        self.assertTrue(all(x["kind"]=="rss" and x["trust"]=="aggregator" and x["content_policy"]=="metadata_only" for x in sources))
        for title,want in [("Lawmakers warn against military action", "geopolitical_risk"),("外交緊張與制裁升級", "geopolitical_risk"),("Shipping disruption threatens oil supply", "transport_risk"),("海峽封鎖恐造成能源供應中斷", "transport_risk")]:
            self.assertIn(want,r.topic_ids(title,cfg))
        self.assertNotIn("geopolitical_risk",r.topic_ids("New pharmaceutical clinical trial",cfg))
        self.assertNotIn("transport_risk",r.topic_ids("New semiconductor factory",cfg))
        self.assertIn("trade",r.topic_ids("外交緊張與制裁升級",cfg))
        cfg={**cfg,"sources":[x for x in sources if x["id"]=="news_geo_en"]}
        raw=b'<rss><channel><item><title>Lawmakers warn against military action</title><link>https://example.com/risk</link><pubDate>Wed, 23 Dec 2026 02:00:00 GMT</pubDate><description>Do not copy this body</description><source url="https://example.com">Publisher</source></item></channel></rss>'
        daily,payload=r.run(cfg,[],self.now,lambda _:raw,mode="news")
        e=payload["events"][0]
        self.assertEqual(e["first_seen_at"],r.stamp(self.now))
        self.assertNotEqual(e["first_seen_at"],e["published_at"])
        self.assertEqual(e["tickers"],[])
        self.assertEqual(e["trust"],"aggregator")
        self.assertEqual(e["evidence"][0]["content"]["kind"],"metadata_only")
        self.assertEqual(daily["outcomes"],[])
        risk=next(g for g in payload["themes"] if g["id"]=="geopolitical_risk")
        self.assertEqual(risk["event_count"],1)
        self.assertEqual(risk["members"],[])
        self.assertEqual(risk["level"],"風險事件觀察（非買賣訊號）")
        later,second=r.run(cfg,[daily],self.now+dt.timedelta(hours=1),lambda _:raw,mode="news")
        self.assertEqual(later["observations"],[])
        self.assertEqual(second["events"][0]["first_seen_at"],e["first_seen_at"])

    def test_reference_publisher_registry_and_explicit_identity(self):
        cfg=json.loads((pathlib.Path(__file__).resolve().parents[1]/"config/market-theme-sources.json").read_text())
        self.assertEqual(len(cfg["reference_publishers"]),21)
        self.assertEqual(len({x["id"] for x in cfg["reference_publishers"]}),21)
        src=next(x for x in cfg["sources"] if x["id"]=="news_ref_edn")
        raw=b'<rss><channel><item><title>Example report</title><link>https://news.google.com/a</link><pubDate>Thu, 24 Dec 2026 03:00:00 GMT</pubDate><source url="https://money.udn.com">EDN</source></item><item><title>Wrong source</title><link>https://news.google.com/b</link><pubDate>Thu, 24 Dec 2026 03:00:00 GMT</pubDate><source url="https://example.com">Other</source></item></channel></rss>'
        h,rows=r.collect_source(src,self.now,lambda _:raw)
        self.assertEqual(h["recent_count"],1)
        self.assertEqual(h["feed_item_count"],2)
        self.assertEqual(rows[0]["publisher"],"EDN")
        self.assertEqual(rows[0]["content"]["kind"],"metadata_only")

    def test_public_clusters_preserve_all_headline_ids(self):
        cfg={"sources":[self.src],"themes":[],"lookback_days":14,"publish_days":30,"max_public_events":500,"max_price_symbols":35,"candidates":[],"case_notes":[]}
        raw=b'<rss><channel><item><title>TSMC production begins</title><link>https://example.com/one</link><pubDate>Thu, 24 Dec 2026 03:00:00 GMT</pubDate></item></channel></rss>'
        daily,p=r.run(cfg,[],self.now,lambda _:raw,mode="news")
        self.assertEqual([e["id"] for e in p["events"]],[x for c in p["event_clusters"] for x in c["member_event_ids"]])
        self.assertEqual(p["event_clusters"][0]["company_mentions"],["台積電 / TSMC"])
        self.assertEqual(p["cluster_scope"]["headline_count"],1)
        self.assertEqual(len(daily["observations"]),1)

    def test_grouped_event_frontend_keeps_original_links_and_raw_mode(self):
        root=pathlib.Path(__file__).resolve().parents[1]
        html=(root/"public/market-theme-radar.html").read_text()
        app=html.split("<script>",1)[1].split("function init(d)",1)[0]
        stub="""
const assert=require('node:assert/strict');
const els=Object.fromEntries(['search','theme','market','trust','recent','eventView','clusterSort','clusterNotice','count','timeline','more','referenceCount','referenceRows'].map(id=>[id,{value:'',innerHTML:'',textContent:'',hidden:false}]));
global.document={getElementById:id=>els[id]};
"""
        run=r"""
const r=(id,title,publisher,url)=>({id,title,publisher,url,trust:'aggregator',tickers:[],themes:[],market_tags:['tw'],published_at:'2026-12-28T01:00:00Z',first_seen_at:'2026-12-28T02:00:00Z',evidence:[{publisher,url,trust:'aggregator',published_at:'2026-12-28T01:00:00Z',status:'報導'}]});
data={events:[r('a','First release','A','https://example.com/a'),r('b','Second report','B','https://example.com/b')],event_clusters:[{id:'z',title:'First release',member_event_ids:['a','b'],member_count:2,publisher_count:2,evidence_count:2,publishers:[{name:'A'},{name:'B'}],tickers:['2330.TW'],company_mentions:['台積電'],themes:[],market_tags:['tw'],first_published_at:'2026-12-28T01:00:00Z',first_published_publisher:'A',first_seen_at:'2026-12-28T02:00:00Z'}]};
els.eventView.value='clusters';renderEvents();assert.match(els.count.textContent,/1 \/ 1/);assert.match(els.timeline.innerHTML,/2 媒體群組/);assert.match(els.timeline.innerHTML,/example.com\/a/);assert.match(els.timeline.innerHTML,/example.com\/b/);assert.match(els.timeline.innerHTML,/2330.TW/);
els.search.value='2330';renderEvents();assert.match(els.count.textContent,/1 \/ 1/);els.search.value='';els.eventView.value='headlines';renderEvents();assert.match(els.count.textContent,/2 \/ 2/);
renderReferences({reference_publishers:[{name:'來源',url:'https://example.com',reference_articles_7d:12,display_category:'專業媒體',status:'verified_discovery',discovery_source_ids:['a']}],source_health:[{id:'a',status:'ok',recent_count:4}]});assert.match(els.referenceRows.innerHTML,/1\/1 成功/);
"""
        subprocess.run(["node","-e",stub+app+run],check=True)

    def test_seed_provenance_and_registry(self):
        root=pathlib.Path(__file__).resolve().parents[1]
        cfg=json.loads((root/"config/market-theme-sources.json").read_text())
        self.assertEqual(len({x["id"] for x in cfg["sources"]+cfg["candidates"]}),len(cfg["sources"]+cfg["candidates"]))
        payload=json.loads((root/"public/market-theme-radar-data.json").read_text())
        self.assertEqual(payload["schema_version"],1);self.assertTrue(payload["events"]);self.assertTrue(payload["source_health"])
        self.assertEqual(len({x["id"] for x in payload["events"]}),len(payload["events"]))
        self.assertTrue(all(r.when(x["first_seen_at"]).tzinfo is not None and x["evidence"] for x in payload["events"]))
if __name__=="__main__":unittest.main()
