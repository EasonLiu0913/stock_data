import unittest
from validate_broker_top15_candidate import parse

def fixture():
    rows=''.join('<tr>'+''.join(f'<td>{v}</td>' for v in [f"B{i}","20","10","10","1%",f"S{i}","10","20","10","1%"])+'</tr>' for i in range(15))
    return '<title>主力賣買超-2330</title><script>var getYMD1 = \'2026/12/30\'; var getYMD2 = \'2026/12/30\';</script><p>單位：張 最後更新日：2026/12/30</p><table>'+rows+'<tr><td>合計買超張數</td><td>150</td><td>合計賣超張數</td><td>150</td></tr></table>'
class TestCandidate(unittest.TestCase):
    def check(self,s,source="yuanta",target="2026-12-30",code="2330"):
        return parse(s.encode(),source,code,target)
    def test_both_sources(self):
        for s in ('yuanta','sinopac'):
            self.assertEqual(self.check(fixture(),s)['buy_top15_lots'],150)
    def test_stale(self):
        with self.assertRaises(ValueError): self.check(fixture(),target="2026-12-31")
    def test_wrong_code(self):
        with self.assertRaises(ValueError): self.check(fixture(),code="2317")
    def test_multiday(self):
        with self.assertRaises(ValueError): self.check(fixture().replace("getYMD1 = '2026/12/30'","getYMD1 = '2026/12/29'"))
    def test_bad_totals(self):
        with self.assertRaises(ValueError): self.check(fixture().replace("<td>150</td>","<td>200</td>",1))
    def test_duplicate(self):
        with self.assertRaises(ValueError): self.check(fixture().replace("<td>B1</td>","<td>B0</td>",1))
    def test_missing_table(self):
        with self.assertRaises(ValueError): self.check(fixture().replace("<td>B1</td>","",1))
    def test_no_unit(self):
        with self.assertRaises(ValueError): self.check(fixture().replace("單位：張",""))
if __name__=="__main__": unittest.main()
