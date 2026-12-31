'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {initial,reserve,promote,finish,HOUR}=require('../scripts/sma_main_request_state');
const {runSourceRound}=require('../scripts/run_sma_main_source_round');
const date='20261208',id='123:1',now=Date.parse('2026-12-08T16:00:00+08:00');
function fixture({state=initial(),failWrite=0,failRead=false,available=date,probeError=false,crawlError=false}={}){
 let current=state,writes=0,t=now;const events=[];
 const store={read:async()=>{if(failRead)throw Error('read failed');return {sha:'sha-'+writes,state:current};},write:async(sha,s)=>{writes++;events.push('write:'+s.status+':'+s.phase);if(writes===failWrite)throw Error('write failed');current=s;return 'commit-'+writes;}};
 const run=()=>runSourceRound({targetDate:date,runId:id,store,clock:()=>t,probe:async()=>{events.push('probe');t+=1000;if(probeError)throw Error('probe failed');return available;},crawl:async(d)=>{events.push('crawl:'+d);t+=2000;if(crawlError)throw Error('crawl failed');}});
 return {run,events,state:()=>current,time:()=>t};
}
test('successful round persists probe then crawl then completion in order',async()=>{const f=fixture();assert.deepEqual(await f.run(),{ready:true,availableDate:date,skipReason:''});assert.deepEqual(f.events,['write:RESERVED:PROBE','probe','write:RESERVED:CRAWL','crawl:'+date,'write:SUCCESS:CRAWL']);assert.equal(f.state().crawlAttemptsByDate[date],1);assert.equal(Date.parse(f.state().nextAllowedAt),f.time()+HOUR);});
for(const available of ['','20261207'])test('not ready does not consume crawl quota '+available,async()=>{const f=fixture({available});const r=await f.run();assert.equal(r.ready,false);assert.equal(r.skipReason,'source_not_ready');assert.deepEqual(f.state().crawlAttemptsByDate,{});assert.deepEqual(f.events,['write:RESERVED:PROBE','probe','write:SUCCESS:PROBE']);});
test('newer source date permits historical target, not newer target',async()=>{const f=fixture({available:'20261209'});assert.equal((await f.run()).ready,true);assert.ok(f.events.includes('crawl:'+date));});
test('invalid source date fails and finalizes without crawl',async()=>{const f=fixture({available:'20260230'});await assert.rejects(f.run());assert.deepEqual(f.events,['write:RESERVED:PROBE','probe','write:FAILED:PROBE']);});
test('read failure blocks source calls',async()=>{const f=fixture({failRead:true});await assert.rejects(f.run(),/read failed/);assert.deepEqual(f.events,[]);});
test('reservation write failure blocks source calls',async()=>{const f=fixture({failWrite:1});await assert.rejects(f.run(),/write failed/);assert.deepEqual(f.events,['write:RESERVED:PROBE']);});
test('promotion write failure blocks crawl',async()=>{const f=fixture({failWrite:2});await assert.rejects(f.run(),/write failed/);assert.deepEqual(f.events,['write:RESERVED:PROBE','probe','write:RESERVED:CRAWL','write:FAILED:PROBE']);});
test('completion write failure is fatal and reservation stays unresolved',async()=>{const f=fixture({failWrite:3});await assert.rejects(f.run(),/write failed/);assert.equal(f.state().status,'RESERVED');assert.equal(f.state().phase,'CRAWL');});
for(const type of ['probe','crawl'])test(type+' failure finalizes failed round',async()=>{const f=fixture({probeError:type==='probe',crawlError:type==='crawl'});await assert.rejects(f.run(),new RegExp(type+' failed'));assert.equal(f.state().status,'FAILED');assert.equal(Date.parse(f.state().nextAllowedAt),f.time()+HOUR);assert.equal(f.state().crawlAttemptsByDate[date]||0,type==='crawl'?1:0);});
test('cooldown skips all source calls and writes',async()=>{let s=reserve({state:initial(),targetDate:date,runId:'old',now:now-2000}).state;s=finish({state:s,targetDate:date,runId:'old',now:now-1000,status:'SUCCESS'});const f=fixture({state:s});assert.equal((await f.run()).skipReason,'SKIP_COOLDOWN');assert.deepEqual(f.events,[]);});
test('unresolved reservation skips all source calls',async()=>{const s=reserve({state:initial(),targetDate:date,runId:'old',now:now-2*HOUR}).state;const f=fixture({state:s});assert.equal((await f.run()).skipReason,'UNRESOLVED_RESERVATION');assert.deepEqual(f.events,[]);});

test('TWSE primary runs once without a Fubon probe or reservation',async()=>{const {runOfficialPrimary}=require('../scripts/run_sma_main_source_round');let calls=0;let r=await runOfficialPrimary({targetDate:'20261230',official:async()=>{calls++;return {ready:true,reason:'twse_official_fallback'}},log:()=>{}});assert.equal(calls,1);assert.equal(r.source,'TWSE_MI_INDEX');assert.equal(r.ready,true);});
test('TWSE primary waits for exact-date MI_INDEX and never reports success on a gap',async()=>{const {runOfficialPrimary}=require('../scripts/run_sma_main_source_round');let r=await runOfficialPrimary({targetDate:'20261230',official:async()=>({ready:false,reason:'same_date_mi_index_missing'}),log:()=>{}});assert.equal(r.ready,false);assert.equal(r.skipReason,'same_date_mi_index_missing');assert.equal(r.availableDate,'');});
