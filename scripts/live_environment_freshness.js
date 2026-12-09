'use strict';
// Live reuse freshness is deliberately separate from historical integrity verification.
const {expectedUsMarketDate}=require('./generate_market_environment');
const {parseDate}=require('./lib/twse_trading_day');
function assessLiveEnvironment({snapshot,forecastDate,baseDate,now=Date.now()}){
 parseDate(forecastDate);parseDate(baseDate);
 if(baseDate>=forecastDate||!Number.isFinite(now))throw Error('Invalid forecast/base date or observation time');
 const cutoff=Date.parse(forecastDate.slice(0,4)+'-'+forecastDate.slice(4,6)+'-'+forecastDate.slice(6,8)+'T09:00:00+08:00');
 const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now)).replaceAll('-','');
 if(today!==forecastDate||now>=cutoff)return {status:'OUTSIDE_LIVE_WINDOW',reusable:false,refreshAllowed:false};
 const expected=expectedUsMarketDate(baseDate,new Date(now));
 const result=(status,reusable=false)=>({status,reusable,refreshAllowed:true,expectedUsDate:expected});
 if(!snapshot)return result('MISSING_SNAPSHOT');
 if(snapshot.forecast_date_compact!==forecastDate||snapshot.base_trade_date_compact!==baseDate)return result('DATE_MISMATCH');
 const generated=Date.parse(snapshot.generated_at),information=Date.parse(snapshot.information_cutoff);
 if(snapshot.historical_reconstruction!==false||!Number.isFinite(generated)||!Number.isFinite(information)||generated>now||information>now||generated>=cutoff||information>=cutoff)return result('INVALID_PIT');
 const freshness=snapshot.data_freshness||{};
 if(!['fresh','holiday_adjusted'].includes(freshness.status)||!snapshot.snapshot_hash)return result('INVALID_SNAPSHOT');
 if(freshness.expected_us_market_date!==expected||freshness.actual_us_market_date!==expected||freshness.source_collection_date!==expected)return result('US_SESSION_CHANGED');
 return result('CURRENT',true);
}
module.exports={assessLiveEnvironment};
