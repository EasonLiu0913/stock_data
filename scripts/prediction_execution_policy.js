'use strict';
// Classification only: this module does not authorize delayed generation.
// A full independently verified input closure is still required.
function classifyExecution({forecastDate, now=Date.now()}) {
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(forecastDate) || !Number.isFinite(now)) throw Error('Invalid forecast date or time');
  const dayStart=Date.parse(forecastDate+'T00:00:00+08:00');
  if (!Number.isFinite(dayStart) || new Date(dayStart+8*3600000).toISOString().slice(0,10)!==forecastDate) throw Error('Invalid forecast calendar date');
  const cutoff=dayStart+9*3600000;
  const sameDay=now>=dayStart && now<dayStart+86400000;
  const mode=now<dayStart?'before_target_day':now<cutoff?'prospective':sameDay?'delayed_reconstruction':'historical_reconstruction';
  return {prediction_mode:mode,decision_cutoff:new Date(cutoff).toISOString(),observed_at:new Date(now).toISOString(),eligible_for_preopen_performance:mode==='prospective',requires_pit_verification:mode!=='prospective'};
}

/**
 * Publish classification is separate from execution classification.
 * The caller must obtain PIT evidence from an independent input-closure audit,
 * not from a wall-clock override or an arbitrary environment flag.
 * This function is a policy helper only; it does not verify evidence itself.
 */
function classifyPublication({forecastDate, now=Date.now(), pitAudit=null}) {
  const execution=classifyExecution({forecastDate,now});
  const date=forecastDate.replaceAll('-','');
  const cutoff=Date.parse(execution.decision_cutoff);
  const verified=pitAudit?.forecast_date===date &&
    Date.parse(pitAudit?.decision_cutoff)===cutoff &&
    pitAudit?.full_model_input_closure_verified===true &&
    pitAudit?.prediction_allowed===true &&
    /^[a-f0-9]{40}$/.test(pitAudit?.pre_cutoff_anchor||'') &&
    /^[a-f0-9]{64}$/.test(pitAudit?.input_closure_sha256||'');
  const status=execution.prediction_mode==='prospective'?'LIVE_PREOPEN':
    (execution.prediction_mode!=='before_target_day' && verified?'DELAYED_PREOPEN':'DELAYED_RESEARCH');
  return {...execution,publication_status:status,
    pit_verified:verified,
    eligible_for_preopen_performance:status==='LIVE_PREOPEN',
    eligible_for_model_performance:status==='LIVE_PREOPEN'||status==='DELAYED_PREOPEN',
    research_only:status==='DELAYED_RESEARCH'};
}

module.exports={classifyExecution,classifyPublication};
