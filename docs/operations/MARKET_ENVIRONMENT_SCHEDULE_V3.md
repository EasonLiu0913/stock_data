# Market Environment schedule V3 — operating contract

## Scope
Production: .github/workflows/prepare-market-environment.yml, activated by 7e096f4379edf06906c379a1a0595a750efb090f.
Main only. Preserve all YouTube upload locks, existing strict validation, original forecast/base date semantics and PIT eligibility restrictions. No prediction or upload permission is granted by environment generation.

## Schedule
Taipei Tue-Sat intended anchors 06:55, 07:25, 07:55. Each has seven opportunities with advance minutes 1303, 1000, 750, 500, 250, 120, 0 (21 total).
| Advance | 06:55 group | 07:25 group | 07:55 group |
|---:|---|---|---|
|1303|previous 09:12|previous 09:42|previous 10:12|
|1000|previous 14:15|previous 14:45|previous 15:15|
|750|previous 18:25|previous 18:55|previous 19:25|
|500|previous 22:35|previous 23:05|previous 23:35|
|250|02:45|03:15|03:45|
|120|04:55|05:25|05:55|
|0|06:55|07:25|07:55|

Use scripts/market_environment_schedule_v3.js. Run creation time anchors most recent matching cron, not runner start; actual time must reach intended anchor before any recovery or generation. A run created more than a complete matching cron period late may have ambiguous occurrence identity. Keep existing Saturday-to-next-trading-day behavior and explicit manual forecast dates. The original 1303-minute band is retained, not the only band.

## Workflow
1. Execute all 91 dedicated regression tests before dispatch.
2. Resolve forecast and base dates; skip not-due schedule.
3. Refresh main and validate existing environment snapshot using full integrity gate. Reuse valid snapshot unless explicit manual force.
4. If not reusable, check all four upstream categories (SMA, TWSE, futures, external market/risk). All missing categories are enumerated before dispatch. 
5. Dispatch each independently via scripts/dispatch_market_environment_recovery.js after durable reservation. Any due opportunity may dispatch; no automatic self-dispatch. The incomplete [03] run must fail even if all repairs were accepted. Later scheduled [03] runs recheck main.
6. If upstream is complete, preserve strict generation, full environment and stock-universe validation, existing historical reconstruction restrictions, tests and data commit behavior.
7. Preserve independent FINRA shadow sidecar; it may still run on a reused snapshot. A reused snapshot is not proof that all current source files remain available.

## Recovery receipt
Authoritative main file: runtime/market-environment/recovery-state.json, schemaVersion 1. Key = forecast date : dataset : source date. Each key may reserve once; never automatically expire or reset. All writes use Contents API blob SHA compare-and-swap. Reservation failure prevents dispatch. Different datasets are handled independently.
Allowlist:
- sma: backfill-fubon-sma-range.yml, base date, stock_batch_size 100, minimum_records 900.
- twse: crawl-twse-mi-index.yml, base date, type ALL.
- futures: crawl-taifex-major-institutional-traders-futures-contracts.yml, base date.
- external: crawl-external-market-indicators.yml, expected US date.
All dispatches use main. No video/upload workflows.

RESERVED: dispatch not yet confirmed. DISPATCHED: API accepted; childRunId only if actually returned (204 may return none). UNCERTAIN: ambiguous HTTP or transport response. All three prevent duplicate dispatch. Never guess a child Run ID, infer one from the latest unrelated run, or retry an ambiguous POST. Record exact parent run and verify child identity from evidence. If recovery remains incomplete, operator investigates child logs, artifacts, data commits and source dates; use established manual recovery as needed without erasing receipts. Automatic receipt reconciliation and child Run ID backfill are not implemented. Deduplication is per key, not a global Fubon rate limiter.

## Acceptance
- [x] Schedule, recovery state and dispatch tests 91/91; full Node suite 1785/1785, run 48090703357 (before YAML integration).
- [x] 21 cron opportunities, existing snapshot gate first, durable recovery dispatch integrated on main.
- [x] Registry contract, Node 24, Public Page Registry CI passed on activation.
- [x] Date CI contract corrected (552426dfd54421556c9e65f2c5f9cd2b731ab3e6).
- [ ] Confirm revised date CI passes.
- [ ] Repository-wide summary normalization remains failing and requires separate scoped maintenance.
- [ ] Validate actual production run: exact SHA, intended time, forecast/base dates, existing snapshot gate, recovery receipts/child runs when needed, output and commit, PIT status and preserved upload locks.
- [ ] Verify future run can reuse valid snapshot without duplicate repair.

## Caveats
21 triggers are opportunities, not guaranteed executions. Github queue delay, concurrency and schedule cancellation may remove opportunities. Historical reconstruction acceptance does not mean point-in-time prediction is permitted. Do not weaken verifier or prediction cutoff to make delayed runs pass. 

## V4 revision (2026-12-09)
Supersedes the V3 schedule table and Saturday target semantics above. Both workflows now target actual Taipei Monday-Friday pre-open sessions. Environment anchors 06:55, 07:25, 07:55, 08:15; prediction anchors 08:30, 08:00, 04:50. Primary anchor advances 1303, 1200, 1100, 1000, 900, 800, 700, 600, 500, 400, 300, 240, 180, 120, 90, 60, 30, 0 minutes; secondary anchors use selected bands, duplicate cron expressions assigned to the first anchor. Exact mappings: scripts/preopen_schedule_v4.js and matching workflow YAML (36 environment, 30 prediction). Creation-time occurrence inference is still ambiguous if creation itself is delayed beyond a matching cron period; no fabricated original trigger time. Holiday, WAITING_DATA and CUTOFF_EXCEEDED skip without dispatch. Existing recovery receipts, strict validation, PIT and YouTube locks unchanged. Scheduled prediction retries preserve existing successful results; no automatic environment-to-prediction dispatch in this revision. CI regression acceptance and actual production run acceptance remain pending until logs are obtained.

## V4 handoff revision
After full environment validation and durable main commit, re-fetch main and verify again; same Taipei trading date before 09:00 only, no historical or post-cutoff environment. Check V1/V2 date/hash and V1 success marker, skip completed or active prediction runs. One durable reservation per forecast date under runtime/market-environment/prediction-handoff/; never automatically retry an ambiguous POST. Dispatch only daily-stock-prediction.yml on main, explicit date, all force flags false. Existing prediction schedules remain independent fallback; active-run checks are conservative and cannot eliminate every race with independent schedule events; workflow concurrency and reuse checks remain. No YouTube changes. Production handoff acceptance pending.
