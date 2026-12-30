'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const c=require('../scripts/lib/twse_corporate_actions');
const day='20261231',capt='20261231T000000Z-42-1',base=c.ROOT_REL+'/observations/'+day+'/'+capt;
const date='2026-12-31T00:00:00Z',finished='2026-12-31T00:02:00Z',sha='a'.repeat(64);
function sample(){
 const latest={schema_version:1,scope:'TWSE',date:day,status:'verified',started_at:date,finished_at:finished,run_id:'42',run_attempt:'1',capture_id:capt,required_sources:[...c.REQUIRED],sources:c.REQUIRED.map(source_id=>({source_id,required:true,status:'verified_empty',row_count:0,observed_at:'2026-12-31T00:01:00Z',url:'https://www.twse.com.tw/source',http_status:200,raw_sha256:sha,raw_path:base+'/'+source_id+'.json'}))};
 return {schema_version:1,scope:'TWSE',date:day,registry_path:c.REGISTRY,registry_sha256:sha,event_count:0,latest,captures:[{path:base+'/manifest.json',capture_id:capt,status:'verified',observed_at:finished,run_id:'42'}]};
}
test('same-calendar-date complete collection accepts genuine zero; rejects fake evidence',()=>{
 assert.deepEqual(c.validateDailyReceipt(sample(),day).errors,[]);
 for(const mutate of [p=>p.latest.sources[0].observed_at='2026-12-30T00:00:00Z',p=>p.latest.sources[0].raw_path='../../else.json',p=>p.latest.status='partial',p=>p.latest.sources[0].row_count=null,p=>p.latest.sources.pop(),p=>p.latest.sources[0].status='unverified',p=>p.latest.run_id='local',p=>p.captures[0].path='wrong.json',p=>p.latest.sources[0].url='https://example.com']){
  const p=sample(); mutate(p);assert.ok(c.validateDailyReceipt(p,day).errors.length);
 }
 assert.ok(c.validateDailyReceipt(sample(),'20261230').errors.length);
});
const observation=(t,values,stage='preview',id='TWTC9U')=>({source_id:id,stage,values,observed_at:t,source_url:'https://www.twse.com.tw/rwd/zh/split/TWTC9U',source_status:'verified',evidence_sha256:sha,evidence_path:c.ROOT_REL+'/bootstrap/raw/test.json'});
const event={event_id:'ETF_SPLIT:0053:20261208',type:'ETF_SPLIT',code:'0053',name:'元大科技市值',event_date_reported:'20261208',observations:[observation('2026-12-01T01:00:00Z',{suspension_start:'20261202',resumption_date:'20261208',units_after_before_ratio:8})]};
test('known-at timestamp not event date; preserves newest prior revision',()=>{
 const e={...event,observations:[...event.observations,observation('2026-12-07T00:00:00Z',{suspension_start:'20261202',resumption_date:'20261208',units_after_before_ratio:9})]};
 assert.equal(c.observationsAt(e,'2026-12-01T00:59:59Z').length,0);
 assert.equal(c.observationsAt(e,'2026-12-05T00:00:00Z')[0].values.units_after_before_ratio,8);
 assert.equal(c.observationsAt(e,'2026-12-07T00:00:00Z')[0].values.units_after_before_ratio,9);
 assert.equal(c.eventsAt({events:[e]},'0053','20261208',{asOf:'2026-12-01T00:59:59Z'}).length,0);
});
test('verified full-day suspension excludes resumption day, conflicted/unknown evidence and intraday halt',()=>{
 const result=observation('2026-12-08T09:00:00Z',{resumption_date:'20261208',reference_price:25},'reference_announced','TWTCAU');
 const eWithResult={...event,observations:[...event.observations,result]};
 const registry={events:[eWithResult]},asOf='2026-12-09T00:00:00Z';
 assert.equal(c.verifiedFullDaySuspension({events:[event]},'0053','20261203','2026-12-03T06:00:00Z'),null);
 const r=c.verifiedFullDaySuspension(registry,'0053','20261203',asOf);
 assert.equal(r.startDate,'20261202');assert.equal(r.endDate,'20261207');
 assert.equal(c.verifiedFullDaySuspension(registry,'0053','20261208',asOf),null);
 assert.equal(c.verifiedFullDaySuspension(registry,'0053','20261203','2026-11-30T00:00:00Z'),null);
 const conflict={...eWithResult,observations:[...eWithResult.observations,observation('2026-12-02T01:00:00Z',{suspension_start:'20261201',resumption_date:'20261208'},'official_schedule_detail','DETAIL')]};
 assert.equal(c.verifiedFullDaySuspension({events:[conflict]},'0053','20261203',asOf),null);
 assert.equal(c.verifiedFullDaySuspension({events:[{...event,type:'TRADING_HALT'}]},'0053','20261203',asOf),null);
 assert.equal(c.verifiedFullDaySuspension({events:[{...event,observations:[{...event.observations[0],evidence_path:null}]}]},'0053','20261203',asOf),null);
});
test('real bootstrap schedule evidence is retained but retrospective knowledge is not historical PIT',()=>{
 const root=path.resolve(__dirname,'..'),r=c.readRegistry(root);
 assert.ok(r.events.length>=2252);
 const red=c.verifiedFullDaySuspension(r,'2431','20261204','2026-12-31T08:00:00Z');
 assert.equal(red.startDate,'20261203');assert.equal(red.endDate,'20261213');
 assert.equal(c.verifiedFullDaySuspension(r,'2431','20261204','2026-12-04T08:00:00Z'),null);
 const summary=c.summarizeBacktestExposure(root,['20261214'],['2431']);
 assert.equal(summary.status,'available');assert.equal(summary.affected_stock_sessions,1);assert.equal(summary.affected_stock_sessions_observed_before_open,0);assert.equal(summary.baseline_unchanged,true);
});

test('producer proof requires the exact same-date run attempt, successful collector, and durable path commit; merges existing evidence',()=>{
 const {buildProof}=require('../scripts/publish_corporate_action_proof');
 const corp=require('../scripts/lib/twse_corporate_actions');
 const date='20261231',capture='20261230T172513664Z-42-1',t0='2026-12-30T17:25:13Z',t1='2026-12-30T17:25:30Z',prefix=corp.ROOT_REL+'/observations/'+date+'/'+capture+'/',hash='a'.repeat(64),commit='b'.repeat(40),blob='c'.repeat(40);
 const receipt={date,scope:'TWSE',schema_version:1,registry_path:corp.REGISTRY,registry_sha256:hash,event_count:1,captures:[{capture_id:capture,path:prefix+'manifest.json',status:'verified',observed_at:t1,run_id:'42'}],latest:{date,scope:'TWSE',schema_version:1,run_id:'42',run_attempt:'1',started_at:t0,finished_at:t1,capture_id:capture,status:'verified',required_sources:[...corp.REQUIRED],sources:corp.REQUIRED.map(source_id=>({source_id,required:true,status:'verified_empty',row_count:0,raw_sha256:hash,raw_path:prefix+source_id+'.json',observed_at:t0,http_status:200,url:'https://www.twse.com.tw/test'}))}};
 const args={date,commit,blob,receipt,run:{id:42,run_attempt:1,head_branch:'main',path:'.github/workflows/'+corp.WORKFLOW,status:'in_progress'},attempt:'1',jobs:[{id:444,name:'collect',run_id:42,status:'completed',conclusion:'success',steps:[{name:'Commit immutable capture and refreshed registry',conclusion:'success'}]}],history:[{sha:commit,author:{login:'github-actions[bot]'},commit:{message:'data: collect TWSE corporate action registry evidence',committer:{date:'2026-12-30T17:25:31Z'}}}],checkedAt:'2026-12-30T17:26:00Z',existing:{schema_version:1,date,records:{'P0-01':{keep:true}}}};
 const result=buildProof(args);
 assert.deepEqual(result.records['P0-01'],{keep:true});assert.equal(result.records['X-11'].blob_sha,blob);assert.equal(result.records['X-11'].job_id,444);assert.equal(result.records['X-11'].run_conclusion,'in_progress');
 for(const patch of [{date:'20261230'},{attempt:'2'},{blob:'bad'},{run:{...args.run,path:'other.yml'}},{jobs:[{...args.jobs[0],conclusion:'failure'}]},{history:[{...args.history[0],sha:'d'.repeat(40)}]},{existing:{schema_version:1,date:'20261230',records:{}}}])assert.throws(()=>buildProof({...args,...patch}));
});
