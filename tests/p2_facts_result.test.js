'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {validateResult}=require('../scripts/finalize_p2_facts_receipt');
const {factsPaths,WORKFLOW}=require('../scripts/lib/p2_facts_source_guard');
const {sourceFingerprint}=require('../scripts/lib/p2_dispatch_receipt');
const date='20261203',sha='a'.repeat(40),blob='b'.repeat(40);
const list={target_date:date,previous_date:'20261202',stocks:[{code:'1101'}]};
const contract={contract_version:1,facts:{schema_version:1,methodology_version:'v1'}};
const facts={target_date:date,previous_date:list.previous_date,schema_version:1,methodology_version:'v1',contract_version:1,stock_count:1,stocks:[{code:'1101',flow:{broker:{status:'available'},margin:{margin_now:1}}}],source_status:Object.fromEntries(['margin','broker_details','mi_index','foreign','investment_trust','dealer'].map(k=>[k,'available'])),source_completeness:{status:'complete',complete_source_count:6,missing_sources:[]}};
function fixture(payload=facts){
 const run=args=>{if(args[0]==='cat-file')return 'blob';if(args[0]==='rev-parse')return blob;if(args[0]==='show'){const p=args[1];return JSON.stringify(p.endsWith('/analysis-facts/'+date+'.json')?payload:p.endsWith('daily-gainers-ai-contract.json')?contract:list);}throw Error('Unexpected git');};
 const evidence=sourceFingerprint(factsPaths(date,list),sha,{git:run});
 return {run,record:{workflow:WORKFLOW,target_date:date,status:'QUEUED',...evidence}};
}
test('committed result requires exact source, stock coverage and six sources',()=>{const f=fixture();assert.equal(validateResult(f.record,sha,{run:f.run}).result_blob,blob);});
test('wrong stock coverage rejects result',()=>{const f=fixture({...facts,stocks:[{code:'1102'}]});assert.throws(()=>validateResult(f.record,sha,{run:f.run}),/stock coverage/);});
test('partial source status rejects result',()=>{const f=fixture({...facts,source_completeness:{status:'partial'}});assert.throws(()=>validateResult(f.record,sha,{run:f.run}),/completeness/);});
test('different source fingerprint rejects result',()=>{const f=fixture();assert.throws(()=>validateResult({...f.record,source_fingerprint:'c'.repeat(64)},sha,{run:f.run}),/source mismatch/);});
test('wrong contract version rejects result',()=>{const f=fixture({...facts,contract_version:2});assert.throws(()=>validateResult(f.record,sha,{run:f.run}),/schema/);});
