'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {buildReceipt,readCommittedReceipt,buildDelayedReceipt}=require('../scripts/prediction_revision_receipt');
const {sha256}=require('../scripts/market_environment_lib');
const date='20261209',base='20261208',commit='a'.repeat(40);
function fixture(final=false){
 const time=final?'06:10':'01:10',us=final?'20261208':'20261207';
 const payload={forecast_date_compact:date,base_trade_date_compact:base,generated_at:'2026-12-09T'+time+':00+08:00',information_cutoff:'2026-12-09T'+time+':00+08:00',historical_reconstruction:false,data_freshness:{status:'fresh',expected_us_market_date:us,actual_us_market_date:us,source_collection_date:us}};
 const environment={...payload,snapshot_hash:sha256(payload)};
 const manifest={forecast_date_compact:date,base_trade_date:'2026-12-08',prediction_mode:'prospective',generated_reports:1052,generated_at:'2026-12-09T'+(final?'08:30':'02:00')+':00+08:00',decision_cutoff:'2026-12-09T09:00:00+08:00',market_environment:{snapshot_hash:environment.snapshot_hash}};
 const readiness={forecast_date:date,base_trade_date:base,checked_at:manifest.generated_at,ready:true,stale_fallback_allowed:false,sources:Object.fromEntries(['price_sma','institutional','margin','broker','twse_index','market_news'].map(k=>[k,{required:true,status:'fresh',expected_date:base,actual_date:base}]))};
 return {date,version:'v1',commit,manifest,environment,readiness,generationStatus:'success'};
}
function rehash(f){const {snapshot_hash,...payload}=f.environment;f.environment.snapshot_hash=sha256(payload);f.manifest.market_environment.snapshot_hash=f.environment.snapshot_hash;}
test('preliminary receipt preserves early US session and exact commit',()=>{const r=buildReceipt(fixture());assert.equal(r.prediction_stage,'preliminary');assert.equal(r.us_market_date,'20261207');assert.equal(r.final_expected_us_market_date,'20261208');assert.equal(r.source_commit,commit);assert.equal(r.generated_reports,1052);assert.equal(r.prediction_allowed,null);assert.equal(r.publication_verified,false);});
test('final receipt uses latest eligible US session',()=>{const r=buildReceipt(fixture(true));assert.equal(r.prediction_stage,'final');assert.equal(r.us_market_date,'20261208');});
test('V2 receipt preserves version identity',()=>assert.equal(buildReceipt({...fixture(true),version:'v2'}).version,'v2'));
for(const [name,mutate,pattern] of [
 ['invalid version',f=>f.version='v3',/version or commit/],
 ['short commit',f=>f.commit='abc123',/version or commit/],
 ['forecast mismatch',f=>f.manifest.forecast_date_compact='20261210',/date mismatch/],
 ['same base date',f=>f.manifest.base_trade_date=date,/date mismatch/],
 ['historical mode',f=>f.manifest.prediction_mode='historical',/prospective/],
 ['failed generation',f=>f.generationStatus='failed',/successful/],
 ['zero reports',f=>f.manifest.generated_reports=0,/successful/],
 ['invalid count',f=>f.manifest.generated_reports=1.5,/successful/],
 ['wrong cutoff',f=>f.manifest.decision_cutoff='2026-12-09T09:01:00+08:00',/timestamps/],
 ['generated at open',f=>f.manifest.generated_at='2026-12-09T09:00:00+08:00',/timestamps/],
 ['environment generated after prediction',f=>f.environment.generated_at='2026-12-09T03:00:00+08:00',/timestamps/],
 ['future information cutoff',f=>f.environment.information_cutoff='2026-12-09T03:00:00+08:00',/timestamps/],
 ['readiness checked later',f=>f.readiness.checked_at='2026-12-09T03:00:00+08:00',/timestamps/],
 ['invalid timestamp',f=>f.manifest.generated_at='bad',/timestamps/],
 ['historical environment',f=>f.environment.historical_reconstruction=true,/identity or PIT/],
 ['tampered environment',f=>f.environment.extra='changed',/hash mismatch/],
 ['wrong manifest hash',f=>f.manifest.market_environment.snapshot_hash='wrong',/hash mismatch/],
 ['readiness false',f=>f.readiness.ready=false,/readiness/],
 ['stale fallback',f=>f.readiness.stale_fallback_allowed=true,/readiness/],
 ['missing source',f=>delete f.readiness.sources.broker,/readiness/],
 ['wrong source date',f=>f.readiness.sources.margin.actual_date='20261207',/readiness/],
 ['wrong US session',f=>{f.environment.data_freshness.actual_us_market_date='20261206';rehash(f);},/US session/],
 ['postclose stale session',f=>{f.environment.generated_at='2026-12-09T06:00:00+08:00';f.environment.information_cutoff=f.environment.generated_at;f.manifest.generated_at='2026-12-09T08:30:00+08:00';rehash(f);},/US session/]
])test(name+' fails closed',()=>{const f=fixture();mutate(f);assert.throws(()=>buildReceipt(f),pattern);});
test('receipt reads all four inputs from same exact Git commit',()=>{const f=fixture();const calls=[];const git=(cmd,args)=>{assert.equal(cmd,'git');assert.equal(args[0],'show');assert.ok(args[1].startsWith(commit+':'));calls.push(args[1]);if(args[1].endsWith('/market_environment.json'))return JSON.stringify(f.environment);if(args[1].endsWith('/manifest.json'))return JSON.stringify(f.manifest);if(args[1].endsWith('/prediction-data-readiness.json'))return JSON.stringify(f.readiness);return 'success\n';};assert.deepEqual(readCommittedReceipt({date,version:'v1',commit,git}),buildReceipt(f));assert.equal(calls.length,4);});
test('missing committed file aborts receipt',()=>assert.throws(()=>readCommittedReceipt({date,version:'v1',commit,git:()=>{throw Error('missing committed file');}}),/missing committed file/));

function delayedFixture(){
 const f=fixture(true);
 Object.assign(f.manifest,{publication_status:'DELAYED_PREOPEN',prediction_mode:'delayed_reconstruction',generated_at:'2026-12-09T11:30:00+08:00',research_only:false,pit_verified:true,eligible_for_model_performance:true,eligible_for_preopen_performance:false,input_closure_sha256:'b'.repeat(64)});
 f.readiness.checked_at='2026-12-09T11:00:00+08:00';
 for(const source of Object.values(f.readiness.sources))source.sha256='c'.repeat(64);
 f.authorization={forecast_date:date,base_trade_date:base,version:f.version,source_commit:commit,manifest_hash:sha256(f.manifest),readiness_hash:sha256(f.readiness),environment_hash:f.environment.snapshot_hash,input_closure_sha256:f.manifest.input_closure_sha256,full_model_input_closure_verified:true,downstream_input_closure_verified:true,prediction_allowed:true};
 // Synthetic trusted verifier for interface unit test only; not a production grant.
 f.verifyAuthorization=({authorization,binding})=>authorization===f.authorization&&binding.source_commit===commit;
 return f;
}
test('delayed receipt preserves real time and excludes prospective trading performance',()=>{const f=delayedFixture();const r=buildDelayedReceipt(f);assert.equal(r.publication_status,'DELAYED_PREOPEN');assert.equal(r.generated_at,f.manifest.generated_at);assert.equal(r.eligible_for_model_performance,true);assert.equal(r.eligible_for_preopen_performance,false);});
for(const [name,mutate] of [
 ['missing trusted verifier',f=>delete f.verifyAuthorization],
 ['verifier rejects',f=>f.verifyAuthorization=()=>false],
 ['asynchronous verifier is not accepted',f=>f.verifyAuthorization=async()=>true],
 ['no downstream closure',f=>f.authorization.downstream_input_closure_verified=false],
 ['no model closure',f=>f.authorization.full_model_input_closure_verified=false],
 ['wrong committed output',f=>f.authorization.source_commit='d'.repeat(40)],
 ['changed manifest',f=>f.manifest.generated_reports--],
 ['changed readiness',f=>f.readiness.sources.broker.sha256='e'.repeat(64)],
 ['research flags',f=>f.manifest.research_only=true],
 ['false prospective eligibility',f=>f.manifest.eligible_for_preopen_performance=true],
 ['post-cutoff environment',f=>{f.environment.generated_at='2026-12-09T09:01:00+08:00';rehash(f);}],
 ['preliminary US session',f=>{f.environment.data_freshness.actual_us_market_date='20261207';rehash(f);}]
])test('delayed receipt rejects '+name,()=>{const f=delayedFixture();mutate(f);assert.throws(()=>buildDelayedReceipt(f));});
