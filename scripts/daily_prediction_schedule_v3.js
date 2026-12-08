'use strict';
// Preserve 04:50 / 08:30 Taipei weekday anchors and reject scheduled live work after open.
const {resolveScheduledCollectionDate}=require('./resolve_scheduled_collection_date');
const {getTradingDayStatus}=require('./lib/twse_trading_day');
const advances=[1303,1000,750,500,250,120,0];
const anchors=[4*60+50,8*60+30];
const slots=anchors.flatMap((anchor,anchorIndex)=>advances.map(advance=>{
 const utc=anchor-480-advance;
 const dayOffset=Math.floor(utc/1440);
 const minute=((utc%1440)+1440)%1440;
 const days=Array.from({length:5},(_,i)=>(i+1+dayOffset+7)%7).sort((a,b)=>a-b);
 const cronDays=days.join(',')==='0,1,2,3,6'?'6,0-3':days.join(',')==='0,1,2,3,4'?'0-4':days.join(',')==='1,2,3,4,5'?'1-5':days.join(',');
 return {schedule:(minute%60)+' '+Math.floor(minute/60)+' * * '+cronDays,advance,anchorIndex};
}));
if(new Set(slots.map(s=>s.schedule)).size!==slots.length)throw Error('Duplicate prediction cron');
function resolvePrediction({schedule,createdAt,now=Date.now()}){
 const slot=slots.find(s=>s.schedule===schedule);
 if(!slot)throw Error('Unmapped prediction schedule');
 const created=new Date(createdAt);
 if(!Number.isFinite(created.getTime())||!Number.isFinite(now)||now<created.getTime())throw Error('Invalid run timing');
 const p=resolveScheduledCollectionDate({schedule,policy:'same_trade_date',scheduleAdvanceMinutes:slot.advance,now:created});
 const status=getTradingDayStatus(p.target_date);
 if(!status.calendarCovered)throw Error('Trading calendar coverage unavailable');
 const d=p.target_date;
 const cutoff=d.slice(0,4)+'-'+d.slice(4,6)+'-'+d.slice(6,8)+'T09:00:00+08:00';
 const due=now>=Date.parse(p.intended_collection_at_utc);
 const beforeOpen=now<Date.parse(cutoff);
 return {...p,is_trading_date:status.isTradingDay,collection_due:due,live_cutoff:cutoff,before_open:beforeOpen,eligible:status.isTradingDay&&due&&beforeOpen,anchor_index:slot.anchorIndex,skip_reason:!status.isTradingDay?'NON_TRADING_DATE':!beforeOpen?'LIVE_CUTOFF_EXCEEDED':!due?'WAITING_DATA':''};
}
async function main(){
 if(!process.env.GITHUB_TOKEN||!process.env.GITHUB_RUN_ID)throw Error('Missing run identity or token');
 const url=process.env.GITHUB_API_URL+'/repos/'+process.env.GITHUB_REPOSITORY+'/actions/runs/'+process.env.GITHUB_RUN_ID;
 const r=await fetch(url,{headers:{Authorization:'Bearer '+process.env.GITHUB_TOKEN,Accept:'application/vnd.github+json'},signal:AbortSignal.timeout(30000),redirect:'error'});
 if(!r.ok)throw Error('Run metadata HTTP '+r.status);
 const p=await r.json();
 if(!p.created_at)throw Error('Missing run created_at');
 console.log(JSON.stringify(resolvePrediction({schedule:process.env.EVENT_SCHEDULE,createdAt:p.created_at})));
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={slots,advances,resolvePrediction};
