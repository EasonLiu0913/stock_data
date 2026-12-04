# Data collection schedule resilience v2 — rollout

Goal: cover observed GitHub schedule delays of 500–1300 minutes without changing dataset ownership or date/quality validators. First wave: SMA and TWSE MI_INDEX. Remaining workflows are not migrated yet.

Each cron expression has an explicit advance value. For a target local collection time T, schedule at T minus advance; offsets are 1303, 1243, ..., 463 minutes (60-minute interval), plus a zero-advance recovery. Each expression is independent, never combine multiple hours in one expression because the date resolver needs the exact slot. The original resolver receives the matched offset, never a blanket 1303. Preserve trading-day calendars, source-date checks, checkpoints, concurrency, manual dates and all YouTube safety locks. MI_INDEX retains its clock gate; SMA retains source readiness and incremental plan. MI_INDEX retains an additional 18:24 recovery. A scheduled caller's explicitly passed date takes precedence over inherited cron in daily-gainers.

Theoretical coverage: for every integer delay 500..1300 there is an offset with 0 <= delay - offset < 60. For a zero delay, the zero-advance slot is on time. This is not a delivery guarantee: delays may vary per event, GitHub may drop schedules, and concurrency can replace pending runs. Actual source publication and execution start may differ. Do not mark missing data as complete. Future waves should add inexpensive source probes, normal not-ready SKIP, source-specific incrementality, weekly/monthly rules, event-driven downstream and schedule telemetry.

Rollout: (1) pilot schedule and date binding; (2) remaining P0 core/important sources; (3) external markets, DST and overnight policies; (4) weekly/monthly; (5) downstream and monitoring; (6) regression and completeness audit. No actual YouTube upload.

## Wave 2 — TWSE core
T86 18:30, margin 21:30, maintenance 22:00: fifteen independently mapped compensation slots plus normal-time recovery (T86 18:30/next-day 00:50; margin 21:30/22:10; maintenance 22:00/23:00/next-day 00:00). Existing date boundaries are preserved. Latest-main checkout, existing-file structural gates, and margin source-not-ready successful skip prevent redundant work; later latest source dates permit exact historical fetch. No relaxation of crawler errors or downstream cutoff. Runtime CI pending.
