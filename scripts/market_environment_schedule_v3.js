'use strict';
// Preserve the three original Taipei Tue-Sat anchors and all existing forecast-date semantics.
const {resolveScheduledCollectionDate}=require('./resolve_scheduled_collection_date');
const {resolveForecastDates}=require('./resolve_forecast_dates');
const advances=[1303,1000,750,500,250,120,0];
const anchors=[22*60+55,23*60+25,23*60+55]; // UTC Mon-Fri
const slots=anchors.flatMap((anchor,index)=>advances.map(advance=>{
 const minute=anchor-advance;
 return {schedule:(minute%60)+' '+Math.floor(minute/60)+' * * 1-5',advance,anchorIndex:index,repairCandidate:index===0};
}));
if(new Set(slots.map(s=>s.schedule)).size!==slots.length)throw Error('Duplicate environment cron');
function resolveEnvironment({schedule,createdAt,now=Date.now()}){
 const slot=slots.find(s=>s.schedule===schedule);
 if(!slot)throw Error('Unmapped market environment schedule');
 const created=new Date(createdAt);
 if(!Number.isFinite(created.getTime())||!Number.isFinite(now)||now<created.getTime())throw Error('Invalid run timing');
 const p=resolveScheduledCollectionDate({schedule,policy:'same_calendar_date',scheduleAdvanceMinutes:slot.advance,now:created});
 const intended=new Date(p.intended_collection_at_utc);
 const dates=resolveForecastDates(intended);
 return {...p,collection_due:now>=intended.getTime(),anchor_index:slot.anchorIndex,repair_candidate:slot.repairCandidate,...dates};
}
async function main(){
 if(!process.env.GITHUB_TOKEN||!process.env.GITHUB_RUN_ID)throw Error('Missing run identity or token');
 const url=process.env.GITHUB_API_URL+'/repos/'+process.env.GITHUB_REPOSITORY+'/actions/runs/'+process.env.GITHUB_RUN_ID;
 const r=await fetch(url,{headers:{Authorization:'Bearer '+process.env.GITHUB_TOKEN,Accept:'application/vnd.github+json'},signal:AbortSignal.timeout(30000),redirect:'error'});
 if(!r.ok)throw Error('Run metadata HTTP '+r.status);
 const p=await r.json();
 if(!p.created_at)throw Error('Missing run created_at');
 console.log(JSON.stringify(resolveEnvironment({schedule:process.env.EVENT_SCHEDULE,createdAt:p.created_at})));
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={slots,advances,resolveEnvironment};
