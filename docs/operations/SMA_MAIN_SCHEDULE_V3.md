# SMA main crawler schedule V3 — operational contract

## Scope and activation
- Main-only. Production entry: .github/workflows/crawl-sma.yml (activation 6084b8431d258a45beba7dc16a36345a7568c1e8).
- Independent retry-sma.yml is manual-only (49bfa564881afbb85bbd9272664ba199ede41a67); it shares concurrency group crawl-sma, not the main guard quota. Prefer main workflow for routine repairs. Manual legacy retry is an exceptional operator action, not a bypass for automatic limits.
- Preserve dynamic universe, existing valid rows, failedList/checkpoints, source-date validation, existing downstream gates, PIT constraints and every YouTube upload lock. No historical rewrite or upload authorized.
- Existing downstream threshold of 100 valid rows is not a proof of complete universe coverage.

## Schedule (Taipei)
- Prior day 18:17 through target day 08:17, hourly: 15 opportunities, 1303 through 463 minutes advance.
- Target day 10:00, 12:00, 14:00: 360, 240, 120 minutes advance.
- Target day 16:00, 18:00, 20:00, 22:00 and next day 00:00, 01:00: six zero-advance opportunities.
- Total 24 opportunities, not 24 source rounds. Midnight slots use 04:00 date boundary.
- Scheduled collection must be due and on an officially covered trading date. Run creation timestamp anchors the most recent matching cron; runner start time does not redefine the target. If GitHub creates the run more than a full cron period late, original occurrence cannot be reliably reconstructed from creation time alone.
- Explicit manual main target is validated as a covered trading day. Manual execution uses the same guard when source I/O is needed.

## Source-round guard
- scripts/sma_main_schedule_v3.js, scripts/sma_main_request_state.js, scripts/run_sma_main_source_round.js.
- runtime/sma-main/request-state.json is authoritative on main (schemaVersion 2). Never reset it on ordinary runs.
- Read the incremental plan first. Complete data needs no source probe; existing downstream recovery remains possible.
- Reserve PROBE using Contents API blob SHA CAS before source I/O. Maximum eight probe reservations per target date.
- If source is ready, persist CRAWL promotion before invoking the existing incremental crawler. Maximum five crawl reservations per target date. Probe-only rounds do not consume crawl quota.
- A round includes its probe and optional crawl; no cooldown between phases. Cooldown starts after source round completion, at least 60 minutes, across target dates. This is not a per-request or all-Fubon-workflow rate limit.
- Failed and ambiguous writes must not authorize new I/O. Do not automatically expire RESERVED. An operator must verify the owner run is terminal, all source processes stopped, and inspect logs/data/state before any reconciliation. Preserve counters and run identity; record evidence, set FAILED and nextAllowedAt no earlier than 60 minutes after verified termination, with SHA CAS. Never reset counters to bypass a cap.
- An interrupted run can leave RESERVED and block later dates. Escalate rather than repeatedly rerunning. A completed source round does not prove data commit or downstream success.
- An hourly opportunity may be skipped because cooldown starts on completion rather than start. A 00:00 probe can make 01:00 ineligible. Caps are maxima, not guaranteed number of attempts.

## Acceptance checklist
- [x] Core Node regression: 1753/1753, 102 SMA main tests, run 48075360404 (before production YAML integration).
- [x] Production 24 cron slots and manual-only independent retry committed.
- [x] Scheduled Collection Date Regression repaired and PASS: 48081402060.
- [x] Scheduled Workflow Registry, Node 24, Public Page Registry PASS on a7d6f4f.
- [ ] Repository-wide schedule summary normalization remains failing; handle separately, no unrelated workflow or upload lock changes.
- [ ] Confirm new production scheduled run uses activated SHA, expected target, due gate, skip reason, and source guard state transitions if source I/O is needed.
- [ ] Verify actual data commit, failedList, dynamic universe coverage, downstream results and no upload.
- [ ] Verify cleanup of unused experimental Retry V3 modules and post-cleanup regression.
