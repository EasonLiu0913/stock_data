import sys,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
import research_bottom_pattern as b

def example(lows=(62,56,60),breakout=74):
    anchors={0:100,15:95,25:78,30:lows[0]+1,37:76,42:lows[1]+1,49:73,54:lows[2]+1,59:breakout}
    a=[]
    for i in range(70):
        keys=sorted(anchors)
        left=max(k for k in keys if k<=min(i,59))
        right=min((k for k in keys if k>=min(i,59)),default=59)
        close=anchors[left] if left==right else anchors[left]+(anchors[right]-anchors[left])*(i-left)/(right-left)
        op=close-0.2
        low=close-1
        if i in (30,42,54):low=lows[(30,42,54).index(i)]
        a.append((op,close+.4,low,close,2000))
    return a

class PatternTests(unittest.TestCase):
    def test_inverse(self):
        a=example()
        p=b.matched_patterns(a,59)
        self.assertIn('inverse',p)
        self.assertEqual(p['inverse']['pivots'],[30,42,54])
        self.assertNotIn('triple',p)
    def test_triple(self):
        a=example((62,61,63))
        self.assertIn('triple',b.matched_patterns(a,59))
        self.assertNotIn('inverse',b.matched_patterns(a,59))
    def test_no_lookahead(self):
        a=example()
        self.assertEqual(b.matched_patterns(a,59),b.matched_patterns(a[:60],59))
        self.assertFalse(b.matched_patterns(a,58))
    def test_gap_rejected(self):
        a=example();a[52]=None
        self.assertFalse(b.matched_patterns(a,59))
    def test_no_breakout(self):
        self.assertFalse(b.matched_patterns(example(breakout=72),59))
    def test_300_price_cap(self):
        a=[tuple(v*4 if k<4 else v for k,v in enumerate(row)) for row in example()]
        self.assertEqual(b.FILTERS['liquid300'],(2000,300))
        self.assertIsNone(b.outcome(a,59,3,300)[1])
        self.assertEqual(b.outcome(a,59,3,100),(None,'price_cap'))
        a=[tuple(v*1.1 if k<4 else v for k,v in enumerate(row)) for row in a]
        self.assertEqual(b.outcome(a,59,3,300),(None,'price_cap'))
    def test_entry_exit_and_cap(self):
        a=example()
        self.assertEqual(b.outcome(a,59,3,50),(None,'price_cap'))
        rr,err=b.outcome(a,59,3,None)
        self.assertIsNone(err);self.assertAlmostEqual(rr,a[62][3]/a[60][0]*(1-b.base.FEE-b.base.TAX)/(1+b.base.FEE)-1)
        self.assertEqual(b.outcome(a[:61],59,3,None),(None,'immature'))
if __name__=='__main__':unittest.main()
