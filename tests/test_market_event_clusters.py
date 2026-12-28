from __future__ import annotations

import copy
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "scripts"))
from market_event_clusters import cluster_events, explicit_stock_codes, publication_key


def event(id, title, publisher="Example Finance", host="https://example.org",
          published="2026-12-28T01:02:00Z", seen="2026-12-28T01:40:00Z",
          precision="timestamp", tickers=None, evidence=None):
    value={
        "id":id, "title":title,"publisher":publisher,"publisher_url":host,
        "url":host+"/"+id,"published_at":published,"first_seen_at":seen,
        "observed_at":seen,"precision":precision,"tickers":tickers or [],
        "themes":["research"],"market_tags":["tw"],"historical_discovery":False,
    }
    value["evidence"]=evidence if evidence is not None else [
        {"source_id":"feed","publisher":publisher,"publisher_url":host,
         "url":value["url"],"published_at":published,"precision":precision,
         "observed_at":seen,"trust":"aggregator","status":"報導／待查證"}
    ]
    return value


class EventClusterTests(unittest.TestCase):

    def test_same_event_time_and_title_variants(self):
        x=event("a","Acme signs major solar panel supply contract in Texas", "Reuters","https://reuters.com")
        y=event("b","Acme signs solar panel supply contract in Texas", "CNBC","https://cnbc.com",
                published="2026-12-28T01:03:00Z",seen="2026-12-28T01:42:00Z")
        saved=copy.deepcopy([x,y]); groups=cluster_events([x,y])
        self.assertEqual([x,y],saved)
        self.assertEqual(len(groups),1)
        g=groups[0]
        self.assertEqual(g["member_count"],2)
        self.assertEqual(g["publisher_count"],2)
        self.assertEqual(g["confidence"],"candidate")
        self.assertEqual(g["first_published_publisher"],"Reuters")
        self.assertEqual(g["first_seen_at"],x["first_seen_at"])
        self.assertEqual(g["member_event_ids"],["a","b"])

    def test_numbered_market_reports_are_not_a_single_event(self):
        titles=["週一(28日)外資券商主要進出上市個股(一)","週一(28日)外資券商主要進出上市個股(二)","週一(28日)外資券商主要進出上櫃個股(一)","週一(28日)外資券商主要進出上櫃個股(二)"]
        self.assertEqual(len(cluster_events([event(str(i),t) for i,t in enumerate(titles)])),4)

    def test_different_counterparty_or_location_or_numbers(self):
        titles=[
            ("Acme signs major solar panel supply agreement with Delta Corporation",
             "Acme signs major solar panel supply agreement with Omega Corporation"),
            ("Acme announces solar panel manufacturing factory expansion in Texas",
             "Acme announces solar panel manufacturing factory expansion in California"),
            ("Acme announces 5 billion solar power factory investment in Texas",
             "Acme announces 7 billion solar power factory investment in Texas"),
        ]
        for a,b in titles:
            with self.subTest(a=a,b=b):
                self.assertEqual(len(cluster_events([event("a",a),event("b",b)])),2)

    def test_same_company_different_announcements(self):
        cases=[
            ("TSMC announces new semiconductor wafer fabrication plant in Germany",
             "TSMC announces quarterly earnings report for semiconductor businesses"),
            ("台積電宣布新建先進製程研發中心","台積電公告董事會通過配現金股利"),
            ("Example Pharma completes clinical trial for cancer treatment",
             "Example Pharma starts clinical trial for cancer treatment"),
        ]
        for a,b in cases:
            with self.subTest(a=a,b=b):
                self.assertEqual(len(cluster_events([event("a",a),event("b",b)])),2)

    def test_rumor_denial_and_confirmed_separate(self):
        titles=[
            "TSMC considers major semiconductor fab expansion in Arizona",
            "TSMC announces major semiconductor fab expansion in Arizona",
            "TSMC denies major semiconductor fab expansion in Arizona",
        ]
        self.assertEqual(len(cluster_events([event(str(i),t) for i,t in enumerate(titles)])),3)

    def test_direction_conflict_in_forecasts(self):
        a=event("a","Example analysts forecast semiconductor earnings increase next quarter")
        b=event("b","Example analysts forecast semiconductor earnings decrease next quarter")
        self.assertEqual(len(cluster_events([a,b])),2)

    def test_cross_language_specific_policy_action(self):
        # Illustrative paraphrases; not a claim that the underlying event is true.
        a=event("a","Trump will not sign export control bill but will let it become law",
                "Reuters","https://reuters.com")
        b=event("b","川普拒簽晶片出口管制法案，允許自動生效",
                "自由財經","https://ltn.com.tw",
                published="2026-12-28T01:22:00Z",seen="2026-12-28T02:00:00Z")
        c=event("c","Trump will veto export control bill",
                "CNBC","https://cnbc.com")
        d=event("d","Trump will sign export control bill")
        groups=cluster_events([a,b,c,d])
        self.assertEqual(len(groups),3)
        self.assertEqual(next(g for g in groups if g["member_count"]==2)["member_event_ids"],["a","b"])

    def test_cross_language_same_sector_not_enough(self):
        a=event("a","China announces new rare earth export control measures")
        b=event("b","中國宣布稀土出口增長")
        self.assertEqual(len(cluster_events([a,b])),2)

    def test_publisher_alias_dedup_and_evidence_retention(self):
        x=event("a","Acme signs major solar panel supply contract in Texas","經濟日報","https://money.udn.com")
        ev2=dict(x["evidence"][0],source_id="another",publisher="UDN",publisher_url="https://udn.com",url="https://udn.com/a2")
        ev3=dict(x["evidence"][0],source_id="wire",publisher="Reuters",publisher_url="https://reuters.com",url="https://reuters.com/a")
        x["evidence"].extend([ev2,ev3])
        y=event("b","Acme signs solar panel supply contract in Texas","Yahoo Finance","https://finance.yahoo.com")
        y["evidence"][0]["original_publisher"]="Reuters"
        group=cluster_events([x,y])[0]
        self.assertEqual(group["member_count"],2)
        self.assertEqual(group["evidence_count"],4)
        self.assertEqual(group["publisher_count"],2)
        self.assertEqual(group["first_publication_uncertain"],True)
        self.assertIsNone(group["first_published_publisher"])
        self.assertEqual({p["id"] for p in group["publishers"]},{"udn","reuters"})
        self.assertEqual(publication_key({"publisher":"未知","url":"https://news.google.com/a"})[0],None)

    def test_published_and_observation_clocks_and_late_report(self):
        x=event("a","Acme signs major solar panel supply contract in Texas","CNBC","https://cnbc.com",
                published="2026-12-28T01:05:00Z",seen="2026-12-28T01:40:00Z")
        y=event("b","Acme signs solar panel supply contract in Texas","Reuters","https://reuters.com",
                published="2026-12-28T01:00:00Z",seen="2026-12-28T02:40:00Z")
        old=cluster_events([x])[0]; new=cluster_events([y,x])[0]
        self.assertEqual(old["id"],new["id"])
        self.assertEqual(new["first_published_at"],y["published_at"])
        self.assertEqual(new["first_published_publisher"],"Reuters")
        self.assertEqual(new["first_seen_at"],x["first_seen_at"])
        self.assertEqual(new["title"],x["title"])

    def test_date_precision_does_not_invent_midnight_first_reporter(self):
        title="Acme signs major solar panel supply contract in Texas"
        x=event("a",title,"Agency","https://agency.gov",published="2026-12-28",precision="date")
        y=event("b",title,"Reuters","https://reuters.com")
        g=cluster_events([x,y])[0]
        self.assertEqual(g["first_published_at"],"2026-12-28")
        self.assertEqual(g["first_publication_precision"],"date")
        self.assertIsNone(g["first_published_publisher"])
        self.assertEqual(g["earliest_timestamped_publication"],y["published_at"])
        self.assertTrue(g["first_publication_uncertain"])
        self.assertEqual(set(g["first_published_candidates"]),{"Agency","Reuters"})

    def test_outside_publication_window_never_merge(self):
        title="Acme signs major solar panel supply contract in Texas"
        a=event("a",title,published="2026-12-26T01:00:00Z")
        b=event("b",title,published="2026-12-28T02:00:00Z")
        self.assertEqual(len(cluster_events([a,b])),2)

    def test_explicit_ticker_and_company_code_only(self):
        x=event("x","台積電（2330）宣布新研發計畫 2026 年投入 TWSE:2454",tickers=["NVDA"])
        self.assertEqual(explicit_stock_codes(x),["2330","2454.TW","NVDA"])
        self.assertEqual(explicit_stock_codes(event("y","台積電新技術 2027 年投資3000億元")),[])
        self.assertEqual(explicit_stock_codes(event("z","NYSE:MP special event")),["MP"])

    def test_duplicate_id_order_deterministic_and_members_conserved(self):
        x=event("a","Acme signs major solar panel supply contract in Texas")
        y=event("b","Acme signs solar panel supply contract in Texas")
        z=event("c","Completely different event")
        a=cluster_events([x,y,z,x]); b=cluster_events([z,y,x])
        self.assertEqual(a,b)
        self.assertEqual(sorted(i for g in a for i in g["member_event_ids"]),["a","b","c"])

    def test_transitive_overlap_cannot_bridge_distinct_events(self):
        a=event("a","Acme signs major solar panel supply contract in Texas")
        b=event("b","Acme signs major solar panel supply contract in Texas and California",
                seen="2026-12-28T01:42:00Z")
        c=event("c","Acme signs major solar panel supply contract in California",
                seen="2026-12-28T01:43:00Z")
        self.assertGreaterEqual(len(cluster_events([a,b,c])),2)
        self.assertEqual(sum(g["member_count"] for g in cluster_events([a,b,c])),3)

if __name__=="__main__":
    unittest.main()
