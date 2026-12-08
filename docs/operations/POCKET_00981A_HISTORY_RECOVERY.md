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


## December 7 daily collection acceptance (recorded December 8 Taipei)

The fixed historical repair baseline above remains unchanged. The separate expanded window 20260707–20261207 now has 103/104 archived snapshots (99.04%); 20261203 remains the only missing date within that window.

- [Daily inventory and source probe](https://github.com/EasonLiu0913/stock_data/actions/runs/47851780654/job/146742074385): 10 collection runs recorded as of 23:15 Taipei, including seven early skips, one successful December 4 manual recovery, one blocked WantGoo attempt, and one stale Pocket response.
- [Original scheduled attempt](https://github.com/EasonLiu0913/stock_data/actions/runs/47785327758/job/146514033560): 17:01:39 Taipei, HTTP 200 but 20261204 holdings returned; no archive write.
- Source probe at 23:15:36 Taipei: 20261207 available, 55 rows, 50 equities, 4 other asset rows and one futures row, equity weight 94.62%. Exact release time unknown.
- [Successful rerun](https://github.com/EasonLiu0913/stock_data/actions/runs/47785327758/job/146755131380): accepted target at 23:36:26 Taipei; preserved all existing dated snapshots. Industry data remained dated 20261127.
- [Data commit](https://github.com/EasonLiu0913/stock_data/commit/73666a59a455bb44392365f9393af807469db204): only four archive files changed. Dated and latest holdings had identical Git blob SHA 8bf4e6ea27391cdb7c350f24cc43cbc76f1f59cc.
- [Automatic Pages handoff](https://github.com/EasonLiu0913/stock_data/commit/65fa49a9bed8f4f96d960f636be8cc67b9376e3a) and [required Pocket target verification](https://github.com/EasonLiu0913/stock_data/commit/5f9f85c5c59c0c4d1b29c552906e34b20bf8bf45): call the reusable Pages workflow after a successful changed archive push; do not rely on a GITHUB_TOKEN push triggering another workflow.
- [Dedicated regression](https://github.com/EasonLiu0913/stock_data/actions/runs/47856778934/job/146759771757): 96/96 PASS.
- [Full regression](https://github.com/EasonLiu0913/stock_data/actions/runs/47856778967/job/146759772503): 1504/1504 PASS.
- [Pages deployment](https://github.com/EasonLiu0913/stock_data/actions/runs/47856731811/job/146759605047): 103 snapshots verified, end 20261207, artifact 16075974457.
- [Chromium acceptance](https://github.com/EasonLiu0913/stock_data/actions/runs/47859640935/job/146769941576): 20261207 displays 55 rows, exact five non-equity quantities, previous session 20261204, no weekend gap, all original gap tests pass, no uncaught page errors.
- [Reusable handoff canary](https://github.com/EasonLiu0913/stock_data/actions/runs/47866443838): archive-gate PASS; real reusable deployment job entered execution, final deployment result pending at the time of recording. Target SHA256 b76cc124012d86221c079fd3d90b483acb5f48e3c5d4949fc9464eef22d0e67b. This canary does not test a new production crawl and push.
- [Schedule summary audit](https://github.com/EasonLiu0913/stock_data/actions/runs/47866443340/job/146793912173): 272 workflows, 88 require normalization, 184 unchanged; separate unresolved maintenance work. Do not apply blanket changes to upload workflows.

No daily cron changes in this acceptance batch. No changes to YouTube upload locks. Do not treat the fixed-window coverage as a guarantee of later daily collection. The change-only publication gate does not automatically repair a failed deployment on a later no-change crawl; explicit deployment recovery remains necessary until a separately validated publication repair mechanism exists. The next true newly committed daily snapshot must still exercise the production handoff end to end.


## Publication handoff and repair acceptance (2026-12-08 Taipei)

This section supersedes the earlier pending handoff result and change-only publication limitation.

- [Reusable Pages handoff](https://github.com/EasonLiu0913/stock_data/actions/runs/47866443838/job/146794155902): PASS; 103 snapshots, requested date 20261207, artifact 16082086183.
- [Publication checker](https://github.com/EasonLiu0913/stock_data/commit/38ca70d3ca413afb2d9cd0c62eeb62592c2998d8) and [daily integration](https://github.com/EasonLiu0913/stock_data/commit/c5bec2a4a7578a4bbed25a404eb7fe52738e6a51): compare committed dated bytes with public index metadata and public snapshot SHA256. Existing matching target skips crawling; REPAIR enables publication; SYNCED skips publication; DEFER on unavailable network or non-404 HTTP errors avoids treating transient errors as confirmed stale data.
- [Dedicated regression](https://github.com/EasonLiu0913/stock_data/actions/runs/47980630553/job/147188799713): 123/123 PASS, zero failures and skips.
- [Full regression](https://github.com/EasonLiu0913/stock_data/actions/runs/47980607760/job/147188740647): 1531/1531 PASS, zero failures and skips.
- [Live synchronization](https://github.com/EasonLiu0913/stock_data/actions/runs/47980673860/job/147188943543): SYNCED at 2026-12-08 11:40:52 Taipei.
- [Repair-only canary](https://github.com/EasonLiu0913/stock_data/actions/runs/47994356520): all required jobs PASS. Simulated missing index entry produced REPAIR with archive_changed=false; actual reusable Pages deployment verified 103 snapshots and target date 20261207, artifact 16138648724; actual public bytes returned SYNCED at 2026-12-08 13:35:52 Taipei. SHA256 b76cc124012d86221c079fd3d90b483acb5f48e3c5d4949fc9464eef22d0e67b at each gate. No archive writes or source crawl.
- Canary acceptance is complete. Real scheduled new-data handoff and real scheduled repair after a publication failure remain live-production observation gates. Repair is currently limited to eligible runs whose expected date equals the existing latest holdings date; early WAITING_DATA, historical targets older than latest, and DEFER do not trigger repair.
- Daily cron times and YouTube locks remain unchanged. The 20261203 historical recovery remains blocked on exact asset amounts and reuse authorization. Global schedule-summary normalization remains a separate unresolved maintenance issue.

## Daily collection V3 operational contract (2026-12-08 Taipei)

This section supersedes prior daily scheduling descriptions, not the fixed historical recovery scope. V3 is configured on main by [52a5f89](https://github.com/EasonLiu0913/stock_data/commit/52a5f89f09056ec504e3fb246936b33d4e4e0bc0). Production execution acceptance remains pending.

- 17 scheduled opportunities per target trading day, not 17 source requests. Taipei slots: previous day 18:47, 20:47, 22:47; target day 00:47, 02:47, 04:47, 06:47, 08:47, 10:30, 12:30, 14:30, 16:30, 17:49, 19:00, 21:30, 23:30; next day 01:30. First 11 opportunities use advance minutes 1303, 1183, 1063, 943, 823, 703, 583, 463, 360, 240, 120; remaining six use zero. Intended times are not guaranteed actual start times. Early compensated slots must wait until 16:30; a late slot does not imply source publication.
- The schedule resolver uses run creation metadata and the explicit cron mapping in scripts/pocket_00981a_schedule_v3.js. The 01:30 slot uses Taipei day boundary 04:00; Friday's overnight opportunity targets Friday. Canonical TWSE closure calendar is config/twse_non_trading_days.json. Unknown mappings, uncovered calendar years, invalid dates or unavailable run metadata must fail closed.
- Existing target or newer latest must not recrawl or overwrite history. Eligible existing target can check public consistency and repair Pages without source access.
- Reserve through scripts/persist_pocket_00981a_request_state.js before source I/O; runtime/pocket-00981a/request-state.json is the durable main-branch guard. Require current blob SHA and confirmed GitHub commit, fail closed on read/write conflicts, unavailable API or unconfirmed commit. No source requests without successful reservation.
- Global cooldown is at least 60 minutes after a recorded completion (or reservation when completion is unavailable), with a maximum five reserved rounds per target. A round may contain multiple HTTP requests and bounded transient retries; five rounds is not a cap of five HTTP requests. The crawler step timeout is ten minutes. HTTP 403 stops and records ACCESS_STOP; no automated unblock or bypass. HTTP 429 stops the round and respects Retry-After when provided; transient 5xx retry is bounded. Persist outcome before archive merge. Unknown outcome must not be interpreted as confirmed success.
- Preserve incremental archive merge, strict source date validation, dated snapshots, automatic reusable Pages handoff and SHA256 checks. No synthetic data, carry-forward, historical overwrite or YouTube upload changes.
- Scheduling simulation is synthetic, not a delivery guarantee; actual queue delay, completion-based cooldown, capped rounds and source availability may reduce coverage. Older queued runs may still use the old workflow definition.

### V3 evidence

- [Guard state tests](https://github.com/EasonLiu0913/stock_data/actions/runs/48003261002/job/147263272822): full 1550/1550.
- [Persistence and HTTP tests](https://github.com/EasonLiu0913/stock_data/actions/runs/48010368401/job/147286559762): full 1576/1576.
- [Guard production integration](https://github.com/EasonLiu0913/stock_data/commit/7942ff3f226dbd89a4edadd9094df1430e921f98).
- [Canonical calendar fix](https://github.com/EasonLiu0913/stock_data/commit/074958883a59c5f208652f4083a598201c620cd9): fixes dedicated sparse-checkout closure regression.
- [Dedicated regression](https://github.com/EasonLiu0913/stock_data/actions/runs/48037154889/job/147376744513): 184/184; [full regression](https://github.com/EasonLiu0913/stock_data/actions/runs/48037155043/job/147376744575): 1592/1592.
- [Final workflow dedicated CI](https://github.com/EasonLiu0913/stock_data/actions/runs/48044281449/job/147401282084): 184/184; [scheduled registry](https://github.com/EasonLiu0913/stock_data/actions/runs/48044281423/job/147401282375): 8/8. Node 24 audit and public page registry passed. Global schedule-summary normalization still fails separately (run 48044281396); no blanket changes authorized.
- At recording, latest holdings remained 20261207, state IDLE with zero reservations. No evidence yet of a real V3 source round.

### Remaining live acceptance gates

- [ ] Identify an actual scheduled run using V3 definition and correct target date; inspect queue delay.
- [ ] Verify actual durable reservation and completion commits and at least one eligible cooldown or existing-data skip.
- [ ] Validate target holdings date, archive commit, unchanged historical snapshots, and actual reusable Pages handoff/public checksum for the next successfully collected date.
- [ ] Observe overnight previous-target resolution in production without forcing extra source requests.
- [ ] Keep 20261203 historical recovery separately blocked pending complete source evidence and reuse authorization.

