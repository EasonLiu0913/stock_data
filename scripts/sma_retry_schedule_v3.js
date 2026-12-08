'use strict';
const {resolveScheduledCollectionDate}=require('./resolve_scheduled_collection_date');
const {getTradingDayStatus}=require('./lib/twse_trading_day');
const slots=[
 ['17 15 * * *',1303],['17 17 * * *',1183],['17 19 * * *',1063],
 ['17 21 * * *',943],['17 23 * * *',823],['17 1 * * *',703],
 ['17 3 * * *',583],['17 5 * * *',463],['0 7 * * *',360],
 ['0 9 * * *',240],['0 11 * * *',120],['0 13 * * *',0]
].map(([schedule,advance])=>({schedule,advance}));
function resolveRetry({schedule,createdAt,now=Date.now()}){
 const slot=slots.find(s=>s.schedule===schedule);
 if(!slot)throw Error('Unmapped SMA retry schedule');
 const created=new Date(createdAt);
 if(!Number.isFinite(created.getTime())||!Number.isFinite(now)||now<created.getTime())throw Error('Invalid run timing');
 const p=resolveScheduledCollectionDate({schedule,policy:'same_trade_date',scheduleAdvanceMinutes:slot.advance,now:created});
 const status=getTradingDayStatus(p.target_date);
 if(!status.calendarCovered)throw Error('TWSE calendar uncovered: '+p.target_date);
 return {...p,is_trading_date:status.isTradingDay,collection_due:now>=Date.parse(p.intended_collection_at_utc)};
}
async function main(){
 const url=process.env.GITHUB_API_URL+'/repos/'+process.env.GITHUB_REPOSITORY+'/actions/runs/'+process.env.GITHUB_RUN_ID;
 if(!process.env.GITHUB_TOKEN||!process.env.GITHUB_RUN_ID)throw Error('Missing run identity or token');
 const response=await fetch(url,{headers:{Authorization:'Bearer '+process.env.GITHUB_TOKEN,Accept:'application/vnd.github+json'},signal:AbortSignal.timeout(30000),redirect:'error'});
 if(!response.ok)throw Error('Run metadata HTTP '+response.status);
 const p=await response.json();
 if(!p.created_at)throw Error('Missing run created_at');
 console.log(JSON.stringify(resolveRetry({schedule:process.env.SCHEDULE_EXPR,createdAt:p.created_at})));
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={slots,resolveRetry};
