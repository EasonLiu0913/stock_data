'use strict';
const {resolveScheduledCollectionDate}=require('./resolve_scheduled_collection_date');
const chartSlots=[
  {
    "schedule": "27 14 * * 0,1,2,3,4",
    "advance": 1303,
    "anchor": 1210
  },
  {
    "schedule": "10 16 * * 0,1,2,3,4",
    "advance": 1200,
    "anchor": 1210
  },
  {
    "schedule": "50 17 * * 0,1,2,3,4",
    "advance": 1100,
    "anchor": 1210
  },
  {
    "schedule": "30 19 * * 0,1,2,3,4",
    "advance": 1000,
    "anchor": 1210
  },
  {
    "schedule": "10 21 * * 0,1,2,3,4",
    "advance": 900,
    "anchor": 1210
  },
  {
    "schedule": "50 22 * * 0,1,2,3,4",
    "advance": 800,
    "anchor": 1210
  },
  {
    "schedule": "30 0 * * 1,2,3,4,5",
    "advance": 700,
    "anchor": 1210
  },
  {
    "schedule": "10 2 * * 1,2,3,4,5",
    "advance": 600,
    "anchor": 1210
  },
  {
    "schedule": "50 3 * * 1,2,3,4,5",
    "advance": 500,
    "anchor": 1210
  },
  {
    "schedule": "30 5 * * 1,2,3,4,5",
    "advance": 400,
    "anchor": 1210
  },
  {
    "schedule": "10 7 * * 1,2,3,4,5",
    "advance": 300,
    "anchor": 1210
  },
  {
    "schedule": "10 8 * * 1,2,3,4,5",
    "advance": 240,
    "anchor": 1210
  },
  {
    "schedule": "10 9 * * 1,2,3,4,5",
    "advance": 180,
    "anchor": 1210
  },
  {
    "schedule": "10 10 * * 1,2,3,4,5",
    "advance": 120,
    "anchor": 1210
  },
  {
    "schedule": "40 10 * * 1,2,3,4,5",
    "advance": 90,
    "anchor": 1210
  },
  {
    "schedule": "10 11 * * 1,2,3,4,5",
    "advance": 60,
    "anchor": 1210
  },
  {
    "schedule": "40 11 * * 1,2,3,4,5",
    "advance": 30,
    "anchor": 1210
  },
  {
    "schedule": "10 12 * * 1,2,3,4,5",
    "advance": 0,
    "anchor": 1210
  },
  {
    "schedule": "3 22 * * 0,1,2,3,4",
    "advance": 1303,
    "anchor": 1666
  },
  {
    "schedule": "16 7 * * 1,2,3,4,5",
    "advance": 750,
    "anchor": 1666
  },
  {
    "schedule": "26 11 * * 1,2,3,4,5",
    "advance": 500,
    "anchor": 1666
  },
  {
    "schedule": "36 15 * * 1,2,3,4,5",
    "advance": 250,
    "anchor": 1666
  },
  {
    "schedule": "46 17 * * 1,2,3,4,5",
    "advance": 120,
    "anchor": 1666
  },
  {
    "schedule": "46 18 * * 1,2,3,4,5",
    "advance": 60,
    "anchor": 1666
  },
  {
    "schedule": "16 19 * * 1,2,3,4,5",
    "advance": 30,
    "anchor": 1666
  },
  {
    "schedule": "46 19 * * 1,2,3,4,5",
    "advance": 0,
    "anchor": 1666
  }
];
const dashboardSlots=[
  {
    "schedule": "57 14 * * 0,1,2,3,4",
    "advance": 1303,
    "anchor": 1240
  },
  {
    "schedule": "40 16 * * 0,1,2,3,4",
    "advance": 1200,
    "anchor": 1240
  },
  {
    "schedule": "20 18 * * 0,1,2,3,4",
    "advance": 1100,
    "anchor": 1240
  },
  {
    "schedule": "0 20 * * 0,1,2,3,4",
    "advance": 1000,
    "anchor": 1240
  },
  {
    "schedule": "40 21 * * 0,1,2,3,4",
    "advance": 900,
    "anchor": 1240
  },
  {
    "schedule": "20 23 * * 0,1,2,3,4",
    "advance": 800,
    "anchor": 1240
  },
  {
    "schedule": "0 1 * * 1,2,3,4,5",
    "advance": 700,
    "anchor": 1240
  },
  {
    "schedule": "40 2 * * 1,2,3,4,5",
    "advance": 600,
    "anchor": 1240
  },
  {
    "schedule": "20 4 * * 1,2,3,4,5",
    "advance": 500,
    "anchor": 1240
  },
  {
    "schedule": "0 6 * * 1,2,3,4,5",
    "advance": 400,
    "anchor": 1240
  },
  {
    "schedule": "40 7 * * 1,2,3,4,5",
    "advance": 300,
    "anchor": 1240
  },
  {
    "schedule": "40 8 * * 1,2,3,4,5",
    "advance": 240,
    "anchor": 1240
  },
  {
    "schedule": "40 9 * * 1,2,3,4,5",
    "advance": 180,
    "anchor": 1240
  },
  {
    "schedule": "40 10 * * 1,2,3,4,5",
    "advance": 120,
    "anchor": 1240
  },
  {
    "schedule": "10 11 * * 1,2,3,4,5",
    "advance": 90,
    "anchor": 1240
  },
  {
    "schedule": "40 11 * * 1,2,3,4,5",
    "advance": 60,
    "anchor": 1240
  },
  {
    "schedule": "10 12 * * 1,2,3,4,5",
    "advance": 30,
    "anchor": 1240
  },
  {
    "schedule": "40 12 * * 1,2,3,4,5",
    "advance": 0,
    "anchor": 1240
  },
  {
    "schedule": "33 22 * * 0,1,2,3,4",
    "advance": 1303,
    "anchor": 1696
  },
  {
    "schedule": "46 7 * * 1,2,3,4,5",
    "advance": 750,
    "anchor": 1696
  },
  {
    "schedule": "56 11 * * 1,2,3,4,5",
    "advance": 500,
    "anchor": 1696
  },
  {
    "schedule": "6 16 * * 1,2,3,4,5",
    "advance": 250,
    "anchor": 1696
  },
  {
    "schedule": "16 18 * * 1,2,3,4,5",
    "advance": 120,
    "anchor": 1696
  },
  {
    "schedule": "16 19 * * 1,2,3,4,5",
    "advance": 60,
    "anchor": 1696
  },
  {
    "schedule": "46 19 * * 1,2,3,4,5",
    "advance": 30,
    "anchor": 1696
  },
  {
    "schedule": "16 20 * * 1,2,3,4,5",
    "advance": 0,
    "anchor": 1696
  }
];
function resolveSlot({slots,schedule,createdAt,now=Date.now(),holidays}){
 const slot=slots.find(s=>s.schedule===schedule);if(!slot)throw Error('Unmapped chart/dashboard schedule');
 const created=new Date(createdAt);if(!Number.isFinite(created.getTime())||!Number.isFinite(now)||now<created.getTime())throw Error('Invalid run timing');
 const p=resolveScheduledCollectionDate({schedule,policy:'same_trade_date',scheduleAdvanceMinutes:slot.advance,dayBoundaryHour:8,now:created,holidays});
 return {...p,collection_due:now>=Date.parse(p.intended_collection_at_utc)};
}
async function main(){
 const {GITHUB_API_URL:api,GITHUB_REPOSITORY:repo,GITHUB_RUN_ID:id,GITHUB_TOKEN:token,EVENT_SCHEDULE:schedule}=process.env;
 if(!api||!repo||!id||!token)throw Error('Missing run identity');
 const r=await fetch(api+'/repos/'+repo+'/actions/runs/'+id,{headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json'},signal:AbortSignal.timeout(30000),redirect:'error'});if(!r.ok)throw Error('Run metadata HTTP '+r.status);
 const p=await r.json();const slots=process.argv[2]==='chart'?chartSlots:process.argv[2]==='dashboard'?dashboardSlots:null;if(!slots)throw Error('Unknown schedule type');
 console.log(JSON.stringify(resolveSlot({slots,schedule,createdAt:p.created_at})));
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={chartSlots,dashboardSlots,resolveSlot};
