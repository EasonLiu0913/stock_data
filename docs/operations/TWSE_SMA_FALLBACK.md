# TWSE official raw-price SMA fallback

The existing Fubon source remains preferred. If its source command fails, the requested date is not yet available, the Fubon-only rate/cooldown budget disallows a new attempt, or the completed Fubon checkpoint does not pass its quality gate, calculate missing rows from the same-date official TWSE MI_INDEX. Do not bypass an unresolved reservation, conceal state/CAS errors, or change any Fubon source quota. If official data cannot pass the existing gate, no fallback rows are published. A valid Fubon row is never replaced by the fallback.

The fallback consumes the last 240 consecutive trading sessions (official calendar). It requires same-date MI_INDEX already committed by the existing daily crawler. Every historical report's exact date and price table are validated. Missing historical dates only are retrieved directly once from TWSE, with raw gzip, exact source URL, observed time and SHA256 stored in `data_twse_sma_fallback/history/`. Future executions reuse the same cached raw response after hash validation. A source refusal, invalid date or missing historical report fails closed.

- OHLC is actual unadjusted market prices only.
- Volume is official shares rounded to lots (1000 shares), not Fubon's potentially different volume scope.
- SMA5/10/20/60/120/240 use only complete consecutive exchange-session closes, exact deterministic half-up cent rounding. No price fill, no suspension estimate, no invented long SMA. A missing close invalidates the corresponding window.
- Corporate actions registry version is recorded for audit. Raw SMA is deliberately not retrospectively adjusted; future observations must never be used as historic point-in-time evidence.
- Legacy filename/schema is preserved for downstream readers. Fallback rows carry `Source: TWSE_MI_INDEX`, `PriceBasis`, `VolumeBasis`.
- A provenance receipt `data_twse_sma_fallback/receipts/YYYYMMDD.json` records source dates, raw SHA256, row-level fallback hashes, original quality gate, run identity, and canonical payload SHA256. It distinguishes fallback from Fubon data even after a later Fubon checkpoint merges missing stocks.

Existing gate unchanged: minimum 95% official universe coverage, every core stock covered, and at least 98% important coverage, using same-date official turnover ranking. Existing workflow schedules and downstream 5%/dealer handoff are unchanged; no YouTube upload.

Validation baseline: 2026-12-30, 240 official trading days 2026-01-02 onward, tested candidate 1326/1395 (95.0538%), 100% core/important coverage. 14,138 field comparisons vs validated research candidate, identical price/volume and stock membership; 19 half-cent SMA ties differ by 0.01 due to deterministic decimal rounding versus research float conversion. Both use observed unadjusted data.
