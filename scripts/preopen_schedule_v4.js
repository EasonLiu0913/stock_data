'use strict';
const {resolveScheduledCollectionDate}=require('./resolve_scheduled_collection_date');
const {resolveExplicitForecastDate, isTradingDate, loadHolidaySet}=require('./resolve_forecast_dates');
const {getTradingDayStatus}=require('./lib/twse_trading_day');
const bands=[1303,1200,1100,1000,900,800,700,600,500,400,300,240,180,120,90,60,30,0];
const environmentSlots=[
  {
    "schedule": "12 1 * * 0,1,2,3,4",
    "advance": 1303,
    "anchorIndex": 0,
    "anchor": 415
  },
  {
    "schedule": "55 2 * * 0,1,2,3,4",
    "advance": 1200,
    "anchorIndex": 0,
    "anchor": 415
  },
  {
    "schedule": "35 4 * * 0,1,2,3,4",
    "advance": 1100,
    "anchorIndex": 0,
    "anchor": 415
  },
  {
    "schedule": "15 6 * * 0,1,2,3,4",
    "advance": 1000,
    "anchorIndex": 0,
    "anchor": 415
  },
  {
    "schedule": "55 7 * * 0,1,2,3,4",
    "advance": 900,
    "anchorIndex": 0,
    "anchor": 415
  },
  {
    "schedule": "35 9 * * 0,1,2,3,4",
    "advance": 800,
    "anchorIndex": 0,
    "anchor": 415
  },
  {
    "schedule": "15 11 * * 0,1,2,3,4",
    "advance": 700,
    "anchorIndex": 0,
    "anchor": 415
  },
  {
    "schedule": "55 12 * * 0,1,2,3,4",
    "advance": 600,
    "anchorIndex": 0,
    "anchor": 415
  },
  {
    "schedule": "35 14 * * 0,1,2,3,4",
    "advance": 500,
    "anchorIndex": 0,
    "anchor": 415
  },
  {
    "schedule": "15 16 * * 0,1,2,3,4",
    "advance": 400,
    "anchorIndex": 0,
    "anchor": 415
  },
  {
    "schedule": "55 17 * * 0,1,2,3,4",
    "advance": 300,
    "anchorIndex": 0,
    "anchor": 415
  },
  {
    "schedule": "55 18 * * 0,1,2,3,4",
    "advance": 240,
    "anchorIndex": 0,
    "anchor": 415
  },
  {
    "schedule": "55 19 * * 0,1,2,3,4",
    "advance": 180,
    "anchorIndex": 0,
    "anchor": 415
  },
  {
    "schedule": "55 20 * * 0,1,2,3,4",
    "advance": 120,
    "anchorIndex": 0,
    "anchor": 415
  },
  {
    "schedule": "25 21 * * 0,1,2,3,4",
    "advance": 90,
    "anchorIndex": 0,
    "anchor": 415
  },
  {
    "schedule": "55 21 * * 0,1,2,3,4",
    "advance": 60,
    "anchorIndex": 0,
    "anchor": 415
  },
  {
    "schedule": "25 22 * * 0,1,2,3,4",
    "advance": 30,
    "anchorIndex": 0,
    "anchor": 415
  },
  {
    "schedule": "55 22 * * 0,1,2,3,4",
    "advance": 0,
    "anchorIndex": 0,
    "anchor": 415
  },
  {
    "schedule": "42 1 * * 0,1,2,3,4",
    "advance": 1303,
    "anchorIndex": 1,
    "anchor": 445
  },
  {
    "schedule": "55 10 * * 0,1,2,3,4",
    "advance": 750,
    "anchorIndex": 1,
    "anchor": 445
  },
  {
    "schedule": "5 15 * * 0,1,2,3,4",
    "advance": 500,
    "anchorIndex": 1,
    "anchor": 445
  },
  {
    "schedule": "15 19 * * 0,1,2,3,4",
    "advance": 250,
    "anchorIndex": 1,
    "anchor": 445
  },
  {
    "schedule": "25 23 * * 0,1,2,3,4",
    "advance": 0,
    "anchorIndex": 1,
    "anchor": 445
  },
  {
    "schedule": "12 2 * * 0,1,2,3,4",
    "advance": 1303,
    "anchorIndex": 2,
    "anchor": 475
  },
  {
    "schedule": "25 11 * * 0,1,2,3,4",
    "advance": 750,
    "anchorIndex": 2,
    "anchor": 475
  },
  {
    "schedule": "35 15 * * 0,1,2,3,4",
    "advance": 500,
    "anchorIndex": 2,
    "anchor": 475
  },
  {
    "schedule": "45 19 * * 0,1,2,3,4",
    "advance": 250,
    "anchorIndex": 2,
    "anchor": 475
  },
  {
    "schedule": "55 23 * * 0,1,2,3,4",
    "advance": 0,
    "anchorIndex": 2,
    "anchor": 475
  },
  {
    "schedule": "32 2 * * 0,1,2,3,4",
    "advance": 1303,
    "anchorIndex": 3,
    "anchor": 495
  },
  {
    "schedule": "45 11 * * 0,1,2,3,4",
    "advance": 750,
    "anchorIndex": 3,
    "anchor": 495
  },
  {
    "schedule": "55 15 * * 0,1,2,3,4",
    "advance": 500,
    "anchorIndex": 3,
    "anchor": 495
  },
  {
    "schedule": "5 20 * * 0,1,2,3,4",
    "advance": 250,
    "anchorIndex": 3,
    "anchor": 495
  },
  {
    "schedule": "15 22 * * 0,1,2,3,4",
    "advance": 120,
    "anchorIndex": 3,
    "anchor": 495
  },
  {
    "schedule": "15 23 * * 0,1,2,3,4",
    "advance": 60,
    "anchorIndex": 3,
    "anchor": 495
  },
  {
    "schedule": "45 23 * * 0,1,2,3,4",
    "advance": 30,
    "anchorIndex": 3,
    "anchor": 495
  },
  {
    "schedule": "15 0 * * 1,2,3,4,5",
    "advance": 0,
    "anchorIndex": 3,
    "anchor": 495
  }
];
const predictionSlots=[
  {
    "schedule": "47 2 * * 0,1,2,3,4",
    "advance": 1303,
    "anchorIndex": 0,
    "anchor": 510
  },
  {
    "schedule": "30 4 * * 0,1,2,3,4",
    "advance": 1200,
    "anchorIndex": 0,
    "anchor": 510
  },
  {
    "schedule": "10 6 * * 0,1,2,3,4",
    "advance": 1100,
    "anchorIndex": 0,
    "anchor": 510
  },
  {
    "schedule": "50 7 * * 0,1,2,3,4",
    "advance": 1000,
    "anchorIndex": 0,
    "anchor": 510
  },
  {
    "schedule": "30 9 * * 0,1,2,3,4",
    "advance": 900,
    "anchorIndex": 0,
    "anchor": 510
  },
  {
    "schedule": "10 11 * * 0,1,2,3,4",
    "advance": 800,
    "anchorIndex": 0,
    "anchor": 510
  },
  {
    "schedule": "50 12 * * 0,1,2,3,4",
    "advance": 700,
    "anchorIndex": 0,
    "anchor": 510
  },
  {
    "schedule": "30 14 * * 0,1,2,3,4",
    "advance": 600,
    "anchorIndex": 0,
    "anchor": 510
  },
  {
    "schedule": "10 16 * * 0,1,2,3,4",
    "advance": 500,
    "anchorIndex": 0,
    "anchor": 510
  },
  {
    "schedule": "50 17 * * 0,1,2,3,4",
    "advance": 400,
    "anchorIndex": 0,
    "anchor": 510
  },
  {
    "schedule": "30 19 * * 0,1,2,3,4",
    "advance": 300,
    "anchorIndex": 0,
    "anchor": 510
  },
  {
    "schedule": "30 20 * * 0,1,2,3,4",
    "advance": 240,
    "anchorIndex": 0,
    "anchor": 510
  },
  {
    "schedule": "30 21 * * 0,1,2,3,4",
    "advance": 180,
    "anchorIndex": 0,
    "anchor": 510
  },
  {
    "schedule": "30 22 * * 0,1,2,3,4",
    "advance": 120,
    "anchorIndex": 0,
    "anchor": 510
  },
  {
    "schedule": "0 23 * * 0,1,2,3,4",
    "advance": 90,
    "anchorIndex": 0,
    "anchor": 510
  },
  {
    "schedule": "30 23 * * 0,1,2,3,4",
    "advance": 60,
    "anchorIndex": 0,
    "anchor": 510
  },
  {
    "schedule": "0 0 * * 1,2,3,4,5",
    "advance": 30,
    "anchorIndex": 0,
    "anchor": 510
  },
  {
    "schedule": "30 0 * * 1,2,3,4,5",
    "advance": 0,
    "anchorIndex": 0,
    "anchor": 510
  },
  {
    "schedule": "17 2 * * 0,1,2,3,4",
    "advance": 1303,
    "anchorIndex": 1,
    "anchor": 480
  },
  {
    "schedule": "30 11 * * 0,1,2,3,4",
    "advance": 750,
    "anchorIndex": 1,
    "anchor": 480
  },
  {
    "schedule": "40 15 * * 0,1,2,3,4",
    "advance": 500,
    "anchorIndex": 1,
    "anchor": 480
  },
  {
    "schedule": "50 19 * * 0,1,2,3,4",
    "advance": 250,
    "anchorIndex": 1,
    "anchor": 480
  },
  {
    "schedule": "0 22 * * 0,1,2,3,4",
    "advance": 120,
    "anchorIndex": 1,
    "anchor": 480
  },
  {
    "schedule": "7 23 * * 0,1,2,3,6",
    "advance": 1303,
    "anchorIndex": 2,
    "anchor": 290
  },
  {
    "schedule": "20 8 * * 0,1,2,3,4",
    "advance": 750,
    "anchorIndex": 2,
    "anchor": 290
  },
  {
    "schedule": "30 12 * * 0,1,2,3,4",
    "advance": 500,
    "anchorIndex": 2,
    "anchor": 290
  },
  {
    "schedule": "40 16 * * 0,1,2,3,4",
    "advance": 250,
    "anchorIndex": 2,
    "anchor": 290
  },
  {
    "schedule": "50 18 * * 0,1,2,3,4",
    "advance": 120,
    "anchorIndex": 2,
    "anchor": 290
  },
  {
    "schedule": "20 20 * * 0,1,2,3,4",
    "advance": 30,
    "anchorIndex": 2,
    "anchor": 290
  },
  {
    "schedule": "50 20 * * 0,1,2,3,4",
    "advance": 0,
    "anchorIndex": 2,
    "anchor": 290
  }
];
function resolveSlot({slots,schedule,createdAt,now=Date.now(),holidays=loadHolidaySet()}){
 const slot=slots.find(s=>s.schedule===schedule);
 if(!slot)throw Error('Unmapped schedule');
 const created=new Date(createdAt);
 if(!Number.isFinite(created.getTime())||!Number.isFinite(now)||now<created.getTime())throw Error('Invalid run timing');
 const p=resolveScheduledCollectionDate({schedule,policy:'same_calendar_date',scheduleAdvanceMinutes:slot.advance,now:created,holidays});
 const d=p.target_date, iso=d.slice(0,4)+'-'+d.slice(4,6)+'-'+d.slice(6,8);
 const intended=new Date(p.intended_collection_at_utc);
 const cutoff=Date.parse(iso+'T09:00:00+08:00');
 const official=getTradingDayStatus(d);
 if(!official.calendarCovered)throw Error('Trading calendar coverage unavailable for '+d);
 const trading=official.isTradingDay&&isTradingDate(iso,holidays);
 const status=!trading?'NON_TRADING_DATE':now>=cutoff?'CUTOFF_EXCEEDED':now<intended.getTime()?'WAITING_DATA':'DUE';
 const dates=trading?resolveExplicitForecastDate(d,intended,holidays):{};
 return {...p,...dates,is_trading_date:trading,collection_due:status==='DUE',status,anchor_index:slot.anchorIndex,repair_candidate:slot.anchorIndex===0,cutoff_at:new Date(cutoff).toISOString()};
}
async function runMetadata(){
 if(!process.env.GITHUB_TOKEN||!process.env.GITHUB_RUN_ID)throw Error('Missing run identity or token');
 const url=process.env.GITHUB_API_URL+'/repos/'+process.env.GITHUB_REPOSITORY+'/actions/runs/'+process.env.GITHUB_RUN_ID;
 const r=await fetch(url,{headers:{Authorization:'Bearer '+process.env.GITHUB_TOKEN,Accept:'application/vnd.github+json'},signal:AbortSignal.timeout(30000),redirect:'error'});
 if(!r.ok)throw Error('Run metadata HTTP '+r.status);
 const p=await r.json();if(!p.created_at)throw Error('Missing run created_at');return p.created_at;
}
function applyEarlyReadiness(result,now,check){
 if(result.status!=='WAITING_DATA')return result;
 let evidence;
 try{evidence=check({forecastDate:result.forecast_target_date_compact,baseDate:result.base_trade_date_compact,now});}
 catch(e){evidence={ready:false,reason:'READINESS_CHECK_FAILED'};}
 return {...result,early_readiness:evidence,...(evidence.ready===true?{status:'EARLY_READY',collection_due:true}:{})};
}
async function main(slots){
 const createdAt=await runMetadata(),now=Date.now();
 const result=resolveSlot({slots,schedule:process.env.EVENT_SCHEDULE,createdAt,now});
 console.log(JSON.stringify(applyEarlyReadiness(result,now,require('./preopen_early_readiness').checkEarlyReadiness)));
}
if(require.main===module)main(predictionSlots).catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={bands,environmentSlots,predictionSlots,resolveSlot,main,applyEarlyReadiness};
