# Daily source migration (2026-12-31)

Fubon HTTP 410 is treated as a retired daily source. Existing historical output, paths, schemas and workflow IDs remain unchanged; no daily retry should query a retired endpoint.

| Item | Primary | Evidence / acceptance |
|---|---|---|
| P0-05 | Cathay stock-perspective branch detail | Exact source date, stock universe, source receipt, existing quality gate |
| P0-06 | Cathay broker-perspective branch amounts (thousand NTD) | 820 configured branches dynamically resolved; per-branch actual selection, date, amount unit, CSV SHA; explicit same-date no-trade confirmation |
| P0-07 | TWSE T86 + MI_INDEX | Exact date; full target data; normalized institutional lot values; receipt & previous accepted history |
| P0-08 | MoneyDJ daily rankings | Existing 36-item workflow/receipt; TWSE computed 20-item backup retained |
| P0-09 | TWSE MI_INDEX and verified historical OHLCV / corporate-action inputs | Existing official calculation, source receipt, quality gate; no Fubon source probe |

Cathay broker-view comparison: 2026-12-29 HSBC, Yuanta-Taipei, SinoPac-Puli, 284 ordered rows match legacy Fubon amounts, including normally displayed unlinked ETF entries. Full-market coverage is not asserted until the live validator reports it. Same-date and identity evidence are mandatory; explicit access refusal stops collection.

T86 replay on 2026-12-30: 1,103 common eligible securities, 1,044 direct rows, 59 market-proven omitted rows, 92,408 numeric values matched; the already accepted historical file is not rewritten. Daily data remains in existing compatibility paths so downstream models are unchanged.

No change to YouTube controls or to scheduling frequency.
