'use strict';
// Offline proposal only. No production cron or source requests.
const {resolveScheduledCollectionDate}=require('./resolve_scheduled_collection_date');
const assert=require('node:assert/strict');
const MIN=60000;
const baseline=[
 ['47 10 * * 0,1,2,3,4',1303],['47 12 * * 0,1,2,3,4',1183],
 ['47 14 * * 0,1,2,3,4',1063],['47 16 * * 0,1,2,3,4',943],
 ['47 18 * * 0,1,2,3,4',823],['47 20 * * 0,1,2,3,4',703],
 ['47 22 * * 0,1,2,3,4',583],['47 0 * * 1,2,3,4,5',463],
 ['30 8 * * 1,2,3,4,5',0],['49 9 * * 1,2,3,4,5',0],['0 11 * * 1,2,3,4,5',0]
].map(([schedule,advance])=>({schedule,advance,boundary:0}));
const extra=[
 ['30 1 * * 1,2,3,4,5',420,0],['30 2 * * 1,2,3,4,5',360,0],
 ['30 3 * * 1,2,3,4,5',300,0],['30 4 * * 1,2,3,4,5',240,0],
 ['30 5 * * 1,2,3,4,5',180,0],['30 6 * * 1,2,3,4,5',120,0],
 ['30 7 * * 1,2,3,4,5',60,0],
 ['30 12 * * 1,2,3,4,5',0,0],['30 13 * * 1,2,3,4,5',0,0],
 ['30 14 * * 1,2,3,4,5',0,0],['30 15 * * 1,2,3,4,5',0,0],
 ['30 16 * * 1,2,3,4,5',0,4],['30 17 * * 1,2,3,4,5',0,4]
].map(([schedule,advance,boundary])=>({schedule,advance,boundary}));
const candidate=[...baseline,...extra];
function simulate(slots,date,delay,release){
 const start=Date.parse(date+'T00:00:00+08:00');
 const end=start+36*60*MIN;
 const releaseAt=start+release*MIN;
 const jobs=[];
 for(const slot of slots){
  // Resolve each scheduled occurrence using the actual shared production resolver.
  for(let offset=-1;offset<=1;offset++){
   const [m,h]=slot.schedule.split(' ').map(Number);
   const utcDay=new Date(start+8*60*MIN+offset*24*60*MIN);
   const scheduled=Date.UTC(utcDay.getUTCFullYear(),utcDay.getUTCMonth(),utcDay.getUTCDate(),h,m);
   const actual=scheduled+delay*MIN;
   const a=resolveScheduledCollectionDate({schedule:slot.schedule,policy:'same_trade_date',scheduleAdvanceMinutes:slot.advance,dayBoundaryHour:slot.boundary,now:new Date(actual)});
   if(a.target_date!==date.replaceAll('-','')||!a.is_trading_date||!a.collection_due||actual>=end)continue;
   if(Date.parse(a.scheduled_at_utc)!==scheduled)continue;
   jobs.push(actual);
  }
 }
 const times=[...new Set(jobs)].sort((a,b)=>a-b);
 const first=times.find(t=>t>=releaseAt);
 return {eligible:times.length,afterRelease:times.filter(t=>t>=releaseAt).length,firstMinutes:first===undefined?null:(first-start)/MIN};
}
if(require.main===module){
 const rows=[];
 for(const delay of [0,60,120,180,240,300,360,420,463,500,700,900,1100,1300,1303]){
  for(const release of [990,1140,1290,1395]){
   rows.push({delay,release,baseline:simulate(baseline,'2026-12-07',delay,release),candidate:simulate(candidate,'2026-12-07',delay,release)});
  }
 }
 for(const row of rows)assert.ok(row.candidate.afterRelease>=row.baseline.afterRelease);
 for(const date of ['2026-12-04','2026-12-07','2026-12-08']){
  const r=simulate(candidate,date,0,1395);
  assert.ok(r.afterRelease>0,'late publication coverage '+date);
 }
 for(const date of ['2026-12-05','2026-12-06'])assert.equal(simulate(candidate,date,0,990).eligible,0);
 console.log('POCKET_V3_SIMULATION',JSON.stringify({baselineSlots:baseline.length,candidateSlots:candidate.length,rows}));
}
module.exports={baseline,candidate,simulate};
