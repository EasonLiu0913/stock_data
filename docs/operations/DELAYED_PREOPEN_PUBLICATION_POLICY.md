# 延遲盤前預測發布規範

Effective policy target: Asia/Taipei trading day, 09:00 information cutoff.
Implementation status: partial; delayed formal publication is NOT enabled as of 2026-12-17.

## Publication classes

- LIVE_PREOPEN: actual prospective generation and publication before the decision cutoff, with validated inputs.
- DELAYED_PREOPEN: generation after the cutoff using independently observed pre-cutoff inputs, frozen model, configuration and dependency versions, with complete PIT authorization. Eligible for model evaluation only, never actual pre-open trading performance.
- DELAYED_RESEARCH: any replay without full authorization, including post-cutoff changes to scoring or normalization policy. Isolated research output; not a formal forecast.

09:00 is the information boundary, not the desired execution deadline. Existing live publication guards MUST remain until an independently verified delayed publication path is implemented. Never override timestamps, fake readiness or mark an incomplete audit as authorized.

## Required evidence

1. Explicit forecast trading date, previous trading date and cutoff.
2. Independently observed immutable main commit before cutoff, not merely a Git committer timestamp.
3. Pinned source bytes, source dates and availability, six required local inputs, exact final US session and market environment.
4. Frozen model, normalizer, parameters, calendar, universe and transitive dependencies. No post-cutoff scoring changes.
5. Complete read/input closure and isolated execution, including downstream feature, strategy tag and enrichment inputs; synchronous read monitoring alone is insufficient.
6. Reproducible V1/V2 outputs, actual timestamps, hashes, matching stock identity and explicit missing-data disclosures.
7. Independent publication authorization bound to the exact output hashes. A boolean, candidate digest or research receipt alone is not authorization.
8. Preserve existing immutable predictions; no destructive overwrite. Publish atomically or fail closed.
9. Preserve separate model and actual prospective trading performance populations. Show real generation time and cutoff in dashboard.
10. Preserve all 30 existing compensation schedule slots and all YouTube upload safety locks.

## Data coverage

Missing small/illiquid stocks need not block all predictions if the approved quality policy allows it. Withhold predictions without valid base-day prices. Missing broker data is not a measured zero. Report coverage, missing codes and reference stock omissions. The current 70% broker threshold is an implementation parameter requiring review, not a universal market-data quality standard.

## Current rollout and blockers

- Daily workflow routes delayed same-day forecasts to pinned verification separately from the legacy research archive.
- Native pinned V1 replay support exists, but no delayed formal publisher is enabled.
- The 20261217 isolated replay generated 1047 V1 and 1047 V2 reports. Run 50004090826 verified read evidence and identified post-cutoff normalization/model adapters. These results remain DELAYED_RESEARCH.
- Dashboard metadata and frontend distinguish generation time and decision cutoff; these are display fields, not proof of authorization.
- Remaining: full independent model/dependency and downstream closure, publication authorization, formal artifact/revision handling, strategy tags, deduplication for authorized delayed results, performance segregation, integration tests and Pages verification.
- Historical 20261217 may only become DELAYED_PREOPEN if equivalence to the actual pre-cutoff model can be established. Otherwise retain research label.

## Evidence and change control

Preserve actual run IDs, artifact hashes and commit SHAs. Any failure must remain visible and must not silently fall back to newer data. Do not enable YouTube upload. Update this document when each remaining capability is implemented and verified.
