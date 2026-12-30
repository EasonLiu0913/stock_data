import copy
import datetime as dt
import hashlib
import importlib.util
import json
import pathlib
import tempfile
import unittest

ROOT=pathlib.Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location("collector",ROOT/"scripts/collect_twse_corporate_actions.py")
c=importlib.util.module_from_spec(spec);spec.loader.exec_module(c)
RAW=ROOT/c.DATA_DIR/"bootstrap/20261230/raw"


class RegistryTests(unittest.TestCase):
    def source(self,id):
        return next(s for s in c.specs("20261230") if s["source_id"]==id)
    def raw(self,name):
        return json.loads((RAW/(name+".json")).read_bytes())
    def test_actual_date_and_schema(self):
        s=self.source("TWT49U")
        s["bounds"]=["20260101","20261231"]
        rows,status,title=c.parse_rows(self.raw("TWT49U_2026"),s,"20261230")
        self.assertEqual(status,"verified")
        self.assertGreater(len(rows),1500)
        e=c.normalize(rows[0],s)
        self.assertIsNone(e["values"]["announcement_at"])
        self.assertEqual(e["event_date_reported"],"20260102")
        self.assertNotIn("latest_eps",e["values"])
        with self.assertRaises(ValueError):
            c.parse_rows(self.raw("TWT49U_2026"),self.source("TWT49U"),"20261230")
    def test_pending_preview_not_zero(self):
        rows,status,_=c.parse_rows(self.raw("TWT48U"),self.source("TWT48U"),"20261230")
        o=c.normalize(rows[0],self.source("TWT48U"))
        self.assertEqual(status,"verified");self.assertIsNone(o["values"]["cash_dividend"]);self.assertTrue(o["values"]["cash_dividend_pending"])
    def test_verified_empty_distress_only_exact_date(self):
        p=self.raw("stop")
        self.assertEqual(c.parse_rows(p,self.source("STOP"),"20261230")[1],"verified_empty")
        with self.assertRaises(ValueError):c.parse_rows(p,self.source("STOP"),"20261231")
        self.assertEqual(c.parse_rows(self.raw("TWTAVU"),self.source("TWTAVU"),"20261230")[1],"verified_empty")
    def test_empty_queries_are_not_generic_success(self):
        s=self.source("TWTAWU");s["bounds"]=["20260901","20260930"]
        self.assertEqual(c.parse_rows(self.raw("halts_20260901_20260930"),s,"20261230")[1],"verified_empty")
        with self.assertRaises(ValueError):c.parse_rows({"stat":"OK","title":"unrelated","fields":[],"data":[]},s,"20261230")
        with self.assertRaises(ValueError):c.parse_rows({"stat":"很抱歉，沒有符合條件的資料!"},s,"20261230")
        self.assertEqual(c.parse_rows({"stat":"很抱歉，沒有符合條件的資料!"},self.source("TWTAUU"),"20261230")[1],"verified_empty")
    def test_split_detail_missing_not_zero(self):
        s=self.source("TWTCAU");s["bounds"]=["20260101","20261230"]
        rows,_,_=c.parse_rows(self.raw("TWTCAU"),s,"20261230")
        e=next(c.normalize(r,s) for r in rows if r["ETF代號"]=="0053")
        out,status=c.parse_detail(self.raw("etf_0053_20261208"),c.detail_spec(e))
        self.assertIsNone(out);self.assertEqual(status,"unavailable_placeholder")
    def test_reduction_exact_official_ratio(self):
        s=self.source("TWTAUU");s["bounds"]=["20260101","20261230"]
        rows,_,_=c.parse_rows(self.raw("TWTAUU"),s,"20261230")
        e=next(c.normalize(r,s) for r in rows if r["股票代號"]=="2431")
        o,status=c.parse_detail(self.raw("red_2431_20261214"),c.detail_spec(e))
        self.assertEqual(o["values"]["suspension_start"],"20261203");self.assertAlmostEqual(o["values"]["shares_after_before_ratio"],.7276355244)
        self.assertIsNone(o["values"]["announcement_at"])
    def test_retains_revisions_not_every_repeat(self):
        e={"event_id":"EX_RIGHT_DIVIDEND:2330:20270101","type":"EX_RIGHT_DIVIDEND","code":"2330","name":"台積電","event_date_reported":"20270101","stage":"preview","source_id":"TWT48U","values":{"cash_dividend":None,"announcement_at":None}}
        registry={"events":[]}
        for i,value in enumerate([None,None,1,None]):
            x=copy.deepcopy(e);x["values"]["cash_dividend"]=value
            receipt={"observed_at":f"2026-12-31T00:0{i}:00+00:00","url":"https://www.twse.com.tw/x","status":"verified"}
            c.merge(registry,[(x,receipt)])
        o=registry["events"][0]["observations"]
        self.assertEqual([r["values"]["cash_dividend"] for r in o],[None,1,None])
        self.assertEqual(o[0]["observed_at"],"2026-12-31T00:00:00+00:00")
    def test_capture_proves_raw_and_failed_does_not_merge(self):
        with tempfile.TemporaryDirectory() as temp:
            r=pathlib.Path(temp);s=self.source("TWT48U");payload=self.raw("TWT48U")
            raw=json.dumps(payload,ensure_ascii=False).encode()
            receipt,events=c.capture(s,"20261230",r,r/"obs",lambda u:(200,raw,payload))
            self.assertEqual(receipt["raw_sha256"],hashlib.sha256(raw).hexdigest())
            self.assertEqual((r/receipt["raw_path"]).read_bytes(),raw);self.assertTrue(events)
            bad,events=c.capture(s,"20261230",r,r/"bad",lambda u:(200,b"{}",{}))
            self.assertEqual(bad["status"],"unverified");self.assertEqual(events,[])
    def test_bootstrap_has_no_fabricated_historical_knowledge(self):
        registry=json.loads((ROOT/c.DATA_DIR/"registry.json").read_bytes())
        self.assertGreaterEqual(len(registry["events"]),2252)
        manifest=json.loads((RAW.parent/"manifest.json").read_bytes())
        self.assertEqual(manifest["kind"],"retrospective_assessment_import")
        for s in manifest["sources"]:
            if s.get("raw_path"):
                self.assertEqual(hashlib.sha256((ROOT/s["raw_path"]).read_bytes()).hexdigest(),s["raw_sha256"])
            self.assertIsNone(s["announcement_at"])

if __name__=="__main__":unittest.main()
