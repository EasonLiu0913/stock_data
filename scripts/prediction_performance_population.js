'use strict';

// Live trading performance must exclude delayed and research publications,
// including older records identified only by their separate authorization proof.
function assertLivePerformance({ manifest, summary, hasDelayedProof = false }) {
  if (hasDelayedProof) throw new Error('Delayed publication cannot enter live performance');
  for (const record of [manifest, summary]) {
    if (!record) continue;
    if (record.research_only === true ||
        record.eligible_for_preopen_performance === false ||
        ['DELAYED_PREOPEN', 'DELAYED_RESEARCH'].includes(record.publication_status) ||
        ['delayed_reconstruction', 'historical_reconstruction'].includes(record.prediction_mode)) {
      throw new Error('Delayed or research publication cannot enter live performance');
    }
  }
}

module.exports = { assertLivePerformance };
