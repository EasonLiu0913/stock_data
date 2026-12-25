import datetime as dt, importlib.util, pathlib, unittest, json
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
    def test_seed_provenance_and_registry(self):
        root=pathlib.Path(__file__).resolve().parents[1]
        cfg=json.loads((root/"config/market-theme-sources.json").read_text())
        self.assertEqual(len({x["id"] for x in cfg["sources"]+cfg["candidates"]}),len(cfg["sources"]+cfg["candidates"]))
        payload=json.loads((root/"public/market-theme-radar-data.json").read_text())
        self.assertEqual(payload["schema_version"],1);self.assertTrue(payload["events"]);self.assertTrue(payload["source_health"])
        self.assertEqual(len({x["id"] for x in payload["events"]}),len(payload["events"]))
        self.assertTrue(all(r.when(x["first_seen_at"]).tzinfo is not None and x["evidence"] for x in payload["events"]))
if __name__=="__main__":unittest.main()
