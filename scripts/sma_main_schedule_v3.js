'use strict';
const {resolveScheduledCollectionDate}=require('./resolve_scheduled_collection_date');
const {getTradingDayStatus}=require('./lib/twse_trading_day');
// Retain all original opportunities; add low-latency and evening recovery.
const slots=[
 ...Array.from({length:14},(_,i)=>({schedule:'17 '+(10+i)+' * * *',advance:1303-i*60,boundary:0})),
 {schedule:'17 0 * * *',advance:463,boundary:0},
 ...[360,240,120].map(advance=>({schedule:'0 '+(8-advance/60)+' * * *',advance,boundary:0})),
 ...[8,10,12,14,16].map(hour=>({schedule:'0 '+hour+' * * *',advance:0,boundary:hour===16?4:0})),
 {schedule:'0 17 * * *',advance:0,boundary:4}
];
function resolveMain({schedule,createdAt,now=Date.now()}){
 const slot=slots.find(s=>s.schedule===schedule);
 if(!slot)throw Error('Unmapped SMA main schedule: '+schedule);
 const created=new Date(createdAt);
 if(!Number.isFinite(created.getTime())||!Number.isFinite(now)||now<created.getTime())throw Error('Invalid run timing');
 const p=resolveScheduledCollectionDate({schedule,policy:'same_trade_date',scheduleAdvanceMinutes:slot.advance,dayBoundaryHour:slot.boundary,now:created});
 const status=getTradingDayStatus(p.target_date);
 if(!status.calendarCovered)throw Error('TWSE calendar uncovered: '+p.target_date);
 return {...p,is_trading_date:status.isTradingDay,collection_due:now>=Date.parse(p.intended_collection_at_utc)};
}
async function main(){
 if(!process.env.GITHUB_TOKEN||!process.env.GITHUB_RUN_ID)throw Error('Missing run identity or token');
 const url=process.env.GITHUB_API_URL+'/repos/'+process.env.GITHUB_REPOSITORY+'/actions/runs/'+process.env.GITHUB_RUN_ID;
 const r=await fetch(url,{headers:{Authorization:'Bearer '+process.env.GITHUB_TOKEN,Accept:'application/vnd.github+json'},signal:AbortSignal.timeout(30000),redirect:'error'});
 if(!r.ok)throw Error('Run metadata HTTP '+r.status);
 const p=await r.json();
 if(!p.created_at)throw Error('Missing run created_at');
 console.log(JSON.stringify(resolveMain({schedule:process.env.SCHEDULE_EXPR,createdAt:p.created_at})));
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={slots,resolveMain};
