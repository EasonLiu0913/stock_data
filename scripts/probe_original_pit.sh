#!/usr/bin/env bash
set -euo pipefail
anchor=$1
date=$2
base=$3
out=$4
[[ "$anchor" =~ ^[a-f0-9]{40}$ && "$date" =~ ^20[0-9]{6}$ && "$base" =~ ^20[0-9]{6}$ ]]
mkdir -p "$out"
for pass in 1 2; do
  work="$RUNNER_TEMP/original-pit-$pass"
  git worktree add --detach --no-checkout "$work" "$anchor"
  git -C "$work" sparse-checkout set scripts config data_history_sma data_twse_institutional_investors data_fubon_broker_details data_market_risk data_twse data_fubon data_twse_margin_balance data_twse_mi_index data_twse_market_chart data_market_news data_market_environment data_market_constraints data_mops_monthly_revenue data_prediction_analysis/monthly-revenue data_prediction_analysis/quarterly-financial-quality
  git -C "$work" checkout --detach "$anchor"
  (
    cd "$work"
    export FORECAST_BASE_DATE="$base" FORECAST_TARGET_DATE="$date" GITHUB_SHA="$anchor" PREDICTION_DELAYED_RESEARCH=1
    if grep -Fq 'const PINNED_REPLAY = ' scripts/generate_all_stock_predictions.js; then export PREDICTION_PINNED_REPLAY=1; fi
    # No post-cutoff code replacement or validation-policy repair.
    if ! node scripts/prepare_and_verify_forecast_inputs.js > "$out/normalization-$pass.log" 2>&1; then
      echo "Original normalization failed on pass $pass"
      tail -n 35 "$out/normalization-$pass.log"
      echo normalization_failed > "$out/status-$pass"; exit 0
    fi
    if ! node scripts/generate_all_stock_predictions.js > "$out/v1-$pass.log" 2>&1; then
      echo v1_failed > "$out/status-$pass"; exit 0
    fi
    if ! node scripts/generate_all_stock_predictions_v2.js --date "$date" > "$out/v2-$pass.log" 2>&1; then
      echo v2_failed > "$out/status-$pass"; exit 0
    fi
    if ! node "$GITHUB_WORKSPACE/scripts/hash_original_pit_outputs.js" "$date" "$base" "$anchor" "$out/hashes-$pass.json"; then
      echo output_inventory_failed > "$out/status-$pass"; exit 0
    fi
    echo completed > "$out/status-$pass"
  )
  git worktree remove --force "$work"
done
node "$GITHUB_WORKSPACE/scripts/compare_original_pit_outputs.js" "$out" "$anchor" "$date" "$base"
