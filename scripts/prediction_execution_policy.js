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
module.exports={classifyExecution};
