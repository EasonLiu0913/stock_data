import json
from pathlib import Path
from math import isfinite
rows=[]
for p in sorted(Path("data_finra/margin_statistics").glob("????-??.json")):
    row=json.loads(p.read_text())
    if row["reference_month"]!=p.stem or row["unit"]!="USD million" or not isfinite(row["debit_usd_million"]) or row["debit_usd_million"]<=0:
        raise ValueError(f"Invalid row: {p}")
    if rows:
        y,m=map(int,rows[-1]["reference_month"].split("-"))
        if p.stem!=f"{y+(m==12):04d}-{m%12+1:02d}":
            raise ValueError(f"Missing month before {p}")
    rows.append(row)
if not rows or rows[0]["reference_month"]!="1997-01":
    raise ValueError("Missing historical coverage")
out=Path("public/data/finra-margin/history.json")
out.parent.mkdir(parents=True,exist_ok=True)
out.write_text(json.dumps({"schema_version":1,"rows":rows},ensure_ascii=False,separators=(",",":"))+"\n")
print(f"PASS: {len(rows)} FINRA months, latest={rows[-1]['reference_month']}")
