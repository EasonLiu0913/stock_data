# 00981A history recovery and Dashboard acceptance

Recorded 2026-12-07 (Asia/Taipei). Scope: 20260707–20261204; do not extend to listing date as part of this recovery. This is an evidence record, not a new data source or an authorization to publish external data.

## Acceptance baseline

- Historical archive: 102 valid snapshots / 103 trading days (99.03%); only 20261203 missing.
- 20260710 and 20261023 are market closures, not missing snapshots.
- Eight legacy update-marker inconsistencies are resolved for display by deriving the index from actual dated snapshots; legacy markers remain unchanged.
- Recovery searches of reachable Git history and available Actions artifact metadata did not find the missing snapshot; this does not rule out unavailable backups.
- External candidate for 20261203: 50 equities, aggregate weight 93.0500%, one futures position. Candidate validation passed, but C_NTD, M_NTD, RDI_NTD and RP_NTD remain unknown. No external reuse authorization verified. No candidate imported or published.
- Production historical archive remains incomplete; do not mark 103/103.

## Evidence and changes

| Evidence | Result |
| --- | --- |
| [Historical audit](https://github.com/EasonLiu0913/stock_data/actions/runs/47771720929) | 103 trading dates, 102 valid, only 20261203 missing |
| [Derived index audit](https://github.com/EasonLiu0913/stock_data/actions/runs/47772066159) | 102 indexed; eight legacy marker issues resolved for display |
| [Backup inventory](https://github.com/EasonLiu0913/stock_data/actions/runs/47783143733) | 18 Pocket runs, 9 Pages runs, no Pages artifacts, no reachable Git candidate |
| [External candidate validation](https://github.com/EasonLiu0913/stock_data/actions/runs/47789395009/job/146527582080) | EQUITY_FUTURES_ONLY; productionImportAllowed=false; temporary candidate removed |
| [Pages index publication](https://github.com/EasonLiu0913/stock_data/commit/5e567acf5fba45570f2bc36f3c3c52b1221e687f) | Compare repository and final publication indices including SHA256 |
| [Browser validation implementation](https://github.com/EasonLiu0913/stock_data/commit/2008bacc1c0a39f243baa9092634d9aef389c196) | Verify selected and previous dated snapshots before rendering |
| [Dedicated regression](https://github.com/EasonLiu0913/stock_data/actions/runs/47834053278/job/146680140877) | 93/93 passed, zero skipped |
| [Project regression](https://github.com/EasonLiu0913/stock_data/actions/runs/47834053250/job/146680142529) | 1501/1501 passed, zero skipped |
| [Pages deployment](https://github.com/EasonLiu0913/stock_data/actions/runs/47833963266/job/146679841786) | 102 published snapshots verified, artifact 16065713528 |
| [Published Chromium smoke test](https://github.com/EasonLiu0913/stock_data/actions/runs/47841582282/job/146706361823) | PUBLISHED_DASHBOARD_SMOKE_PASS at 2026-12-07T14:25:39Z |

## Dashboard scope: accepted

- [x] Compute historical coverage from dated files and trading calendar within first and last archived date.
- [x] Identify missing 20261203; suppress single-session change and new-holding markers across missing trading dates.
- [x] Preserve shares-to-lots conversion only for equities; retain futures contracts and currency amounts.
- [x] Generate snapshot-index.json only in the publication payload; validate all archived snapshots against final published payload.
- [x] Check index consistency, raw SHA256 and metadata for selected and prior dated snapshot in browser.
- [x] Published Chromium: December 4 renders 56 rows, 1533 contracts, cash 11487169610 NTD; gap warning and zero new markers.
- [x] Published Chromium: December 2 compares to December 1; December 3 direct link shows missing-data error, no silent fallback; zero uncaught page errors.

The hash checks establish consistency with the published index, not independent authenticity of the source. Coverage is bounded by archive start/end, not a claim that later trading days have been collected. The published index is required for the Dashboard; a local checkout must generate it before serving the page.

## Outstanding recovery gates

- [ ] Obtain the four missing asset amounts for the actual 20261203 holding date with primary-source evidence.
- [ ] Confirm permissible reuse and public redistribution for any external data.
- [ ] Independently reconcile full snapshot, including exact units, date, source, provenance and all required asset fields.
- [ ] Perform authorized isolated backfill using the existing archive merge rules; do not change old source attribution or overwrite valid snapshots.
- [ ] Re-audit 103/103 for this fixed historical window and rerun publication and browser regression.

No synthetic zeros, prior-day carry-forwards, or unapproved partial snapshots may satisfy these gates. Do not retry blocked external access or bypass access restrictions. The candidate contract is not a production import authorization.

## Operational boundaries

No changes to daily collection schedule or YouTube upload locks in this Dashboard acceptance step. Do not manually dispatch 20261207 as part of this historical repair. Daily production collection status is outside this fixed historical acceptance. The separate global schedule-summary CI failures are not resolved by these tests.

Published smoke test is intentionally tied to this historical acceptance baseline; after authorized 20261203 recovery, update its expected gap behavior and revalidate. It is manually runnable and triggered by its own workflow changes, not every deployment.

Dashboard: https://easonliu0913.github.io/stock_data/public/pocket-00981A.html
