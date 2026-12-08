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
 // Compare subset designs without removing any existing high-delay compensation.
 // Require a publication opportunity within the next day's 08:00 cutoff.
 const cutoff=32*60;
 const delays=[0,60,120,180,240,300,360,420,463,500,700,900,1100,1300,1303];
 const releases=[990,1140,1290,1395];
 const dates=['2026-12-04','2026-12-07','2026-12-08'];
 const scenarios=dates.flatMap(date=>delays.flatMap(delay=>releases.map(release=>({date,delay,release}))));
 const score=slots=>{
  const results=scenarios.map(s=>({...s,...simulate(slots,s.date,s.delay,s.release)}));
  const covered=results.filter(r=>r.firstMinutes!==null&&r.firstMinutes<=cutoff);
  return {slots:slots.length,covered:covered.length,total:results.length,worstWait:Math.max(...covered.map(r=>r.firstMinutes-r.release)),meanWait:Math.round(covered.reduce((a,r)=>a+r.firstMinutes-r.release,0)/covered.length)};
 };
 const designs=[
  ['baseline',baseline],
  ['full',candidate],
  ['evening-only',[...baseline,...extra.slice(7)]],
  ['balanced',[...baseline,...extra.filter((s,i)=>[0,2,4,6,7,9,10,11,12].includes(i))]],
  ['compact',[...baseline,...extra.filter((s,i)=>[1,3,5,8,10,12].includes(i))]]
 ];
 console.log('POCKET_V3_SUBSET_COMPARISON',JSON.stringify(designs.map(([name,slots])=>({name,...score(slots),added:slots.slice(baseline.length)}))));

}

// Deterministic variable-delay and cooldown stress test. No source calls.
// Treat each eligible occurrence as an opportunity; serialize source attempts,
// not GitHub's pending-job cancellation (that remains a separate live risk).
function stress(slots,date,delayFor,release,cooldown=60){
 const start=Date.parse(date+'T00:00:00+08:00'),end=start+32*60*MIN;
 const jobs=[];
 for(const [i,slot] of slots.entries()){
  for(let offset=-1;offset<=1;offset++){
   const [m,h]=slot.schedule.split(' ').map(Number);
   const day=new Date(start+8*60*MIN+offset*24*60*MIN);
   const scheduled=Date.UTC(day.getUTCFullYear(),day.getUTCMonth(),day.getUTCDate(),h,m);
   const actual=scheduled+delayFor(i,offset)*MIN;
   if(actual>=end)continue;
   const a=resolveScheduledCollectionDate({schedule:slot.schedule,policy:'same_trade_date',scheduleAdvanceMinutes:slot.advance,dayBoundaryHour:slot.boundary,now:new Date(actual)});
   if(Date.parse(a.scheduled_at_utc)!==scheduled||a.target_date!==date.replaceAll('-','')||!a.is_trading_date||!a.collection_due)continue;
   jobs.push(actual);
  }
 }
 let last=-Infinity,attempts=0,skipped=0;
 for(const actual of [...new Set(jobs)].sort((a,b)=>a-b)){
  if(actual-last<cooldown*MIN){skipped++;continue;}
  last=actual;attempts++;
  if(actual>=start+release*MIN)return {wait:(actual-start)/MIN-release,attempts,skipped};
 }
 return {wait:null,attempts,skipped};
}
if(require.main===module){
 const plans=[['baseline',baseline],['full',candidate],['balanced',[...baseline,...extra.filter((s,i)=>[0,2,4,6,7,9,10,11,12].includes(i))]],['compact',[...baseline,...extra.filter((s,i)=>[1,3,5,8,10,12].includes(i))]]];
 const observed=[486,489,438,369,355,319,302,491];
 const patterns=[
 ['constant0',()=>0],['constant300',()=>300],['constant500',()=>500],['constant1303',()=>1303],
 ['observed-cycle',(i,o)=>observed[(i+o+16)%8]],
 ['mixed-low',(i,o)=>(i*137+(o+1)*71)%501],
 ['mixed-wide',(i,o)=>(i*293+(o+1)*187)%1304],
 ['alternating',(i,o)=>(i+o)%2===0?0:1303]
 ];
 const rows=[];
 for(const [name,slots] of plans)for(const [pattern,fn] of patterns){
  const results=['2026-12-04','2026-12-07','2026-12-08'].flatMap(date=>[990,1140,1290,1395].map(release=>stress(slots,date,fn,release)));
  const ok=results.filter(r=>r.wait!==null);
  rows.push({name,pattern,total:results.length,covered:ok.length,meanWait:ok.length?Math.round(ok.reduce((s,r)=>s+r.wait,0)/ok.length):null,worstWait:ok.length?Math.max(...ok.map(r=>r.wait)):null,maxAttempts:Math.max(...results.map(r=>r.attempts)),cooldownSkips:results.reduce((s,r)=>s+r.skipped,0)});
 }
 console.log('POCKET_V3_COOLDOWN_STRESS',JSON.stringify(rows));
}
module.exports={baseline,candidate,simulate,stress};
