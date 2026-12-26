'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const crypto = require('node:crypto');
const { DAILY_GAINERS_AI_CONTRACT: C } = require('../scripts/lib/daily_gainers_ai_contract');
const { expectedPaths, dateFiles, inspectDate, plan, sameFacts } = require('../scripts/daily_gainers_pipeline');
const date='20261224', prev='20261223', now=new Date('2026-12-26T10:40:00Z'), calendar={years:{2026:['20261225']}};
const files=expectedPaths(date,prev), out=dateFiles(date), keys=['margin','broker_details','mi_index','foreign','investment_trust','dealer'];
const codes=[{code:'1101'},{code:'2330'}], digest=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
function setup() {
  const records=new Map();
  const io={exists:p=>records.has(p),json:p=>records.get(p)||null,sha:p=>digest(records.get(p))};
  for(const [k,p] of Object.entries(files)) if(k!=='facts')records.set(p,{date});
  records.set(files.list,{target_date:date,previous_date:prev,stock_count:2,stocks:codes});
  records.set(files.broker_details,{date,complete:true,stocks:{}});
  records.set(files.mi_index,{date,tables:[{}]});
  for(const k of ['foreign','investment_trust','dealer'])records.set(files[k],{date,stat:'OK',fields:['code'],data:[['1101']]});
  const facts={...C.facts,target_date:date,previous_date:prev,source_list_file:files.list,stock_count:2,stocks:codes,
    source_files:Object.fromEntries(Object.entries(files).filter(([k])=>!['facts','list'].includes(k))),source_status:Object.fromEntries(keys.map(k=>[k,'available'])),
    source_completeness:{status:'complete',required_source_count:6,complete_source_count:6,missing_sources:[]}};
  const receipt=()=>records.set(out.receipt,{schema_version:'official-numeric-receipt-v1',target_date:date,status:'PASS',stock_count:2,check_count:10,failed_count:0,source_sha256:Object.fromEntries(Object.entries(files).map(([k,p])=>[k,{path:p,sha256:io.sha(p)}]))});
  const news=()=>records.set(out.news,{...C.news,target_date:date,stock_count:2,analyses:codes});
  const pending=()=>records.set(out.pending,{...C.ai,target_date:date,source_facts_file:files.facts,stock_count:2,analyses:codes,source_facts_sha256:io.sha(files.facts),source_news_sha256:io.sha(out.news)});
  const complete=()=>{records.set(out.ai,records.get(out.pending));records.set(out.unified,{...C.published,target_date:date,stock_count:2,generation_mode:'ai_verified',analyses:codes});records.set(out.market,{...C.market_summary,contract_version:C.contract_version,target_date:date,status:'final',coverage:{overall:'complete'},source_lineage:{analysis:{sha256:io.sha(out.unified)},facts:{sha256:io.sha(files.facts)},news:{sha256:io.sha(out.news)}}});};
  const options={root:'/fixture',calendar,now,io};
  return {records,io,facts,receipt,news,pending,complete,options,state:()=>inspectDate(date,options)};
}
test('a closed-date pipeline advances strictly from inputs to Facts, S01, news, AI and FINAL',()=>{
  const f=setup();assert.equal(f.state().stage,'WAITING_FACTS');
  f.records.set(files.facts,f.facts);assert.equal(f.state().stage,'WAITING_S01');
  f.receipt();assert.equal(f.state().stage,'WAITING_NEWS');
  f.news();assert.equal(f.state().stage,'WAITING_AI');
  f.pending();assert.equal(f.state().stage,'WAITING_PUBLISH');
  f.complete();assert.equal(f.state().stage,'COMPLETE');
});
test('missing or wrong-date source stops before research',()=>{
  const f=setup();f.records.delete(files.margin);assert.equal(f.state().stage,'WAITING_SOURCE');
  f.records.set(files.margin,{date});f.records.set(files.foreign,{date:prev,stat:'OK',fields:[],data:[[]]});assert.equal(f.state().source_ready,false);
});
test('receipt with modified source hash or wrong path is invalid even if PASS',()=>{
  const f=setup();f.records.set(files.facts,f.facts);f.receipt();f.records.set(files.margin,{date,changed:true});assert.equal(f.state().stage,'WAITING_S01');
  f.receipt();f.records.get(out.receipt).source_sha256.margin.path=files.dealer;assert.equal(f.state().s01_pass,false);
});
test('stale candidate bound to old facts/news is never publishable',()=>{
  const f=setup();f.records.set(files.facts,f.facts);f.receipt();f.news();f.pending();assert.equal(f.state().pending_ready,true);
  f.records.set(out.news,{...f.records.get(out.news),updated:true});assert.equal(f.state().stage,'WAITING_AI');
  f.pending();f.records.get(out.pending).source_facts_sha256='wrong';assert.equal(f.state().pending_ready,false);
});
test('wrong stock order or final output lineage stays incomplete',()=>{
  const f=setup();f.records.set(files.facts,f.facts);f.receipt();f.news();f.pending();
  f.records.get(out.pending).analyses=[...codes].reverse();assert.equal(f.state().pending_ready,false);
  f.pending();f.complete();f.records.get(out.market).source_lineage.facts.sha256='old';assert.equal(f.state().final_ready,false);
});
test('planner selects only eligible missing stages on holiday/weekend',()=>{
  const f=setup();f.records.set(files.facts,f.facts);
  assert.equal(plan('facts',f.options).date,date);assert.equal(plan('ai',f.options).date,null);
  f.receipt();assert.equal(plan('facts',f.options).date,null);assert.equal(plan('ai',f.options).date,date);
  f.news();f.pending();assert.equal(plan('ai',f.options).date,null);assert.equal(plan('publish',f.options).date,date);
  f.complete();assert.equal(plan('publish',f.options).date,null);
  assert.equal(inspectDate('20261225',f.options).stage,'NOT_CLOSED');
  assert.equal(inspectDate('20261228',f.options).stage,'NOT_CLOSED');
});
test('identical semantic Facts preserve original bytes; numeric changes are not ignored',()=>{
  assert.equal(sameFacts({generated_at:'y',source:{b:2,a:1}},{generated_at:'x',source:{a:1,b:2}}),true);
  assert.equal(sameFacts({generated_at:'y',source:{a:2}},{generated_at:'x',source:{a:1}}),false);
});
