'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createReceipt,decideDeployment}=require('../scripts/pages_deployment_receipt');
const fingerprint={schema_version:1,sha256:'a'.repeat(64),files:12,bytes:100};
const evidence={deployment_id:'123',run_id:'456',run_attempt:'1',repository:'owner/repo',environment:'github-pages',source_commit:'b'.repeat(40),state:'success'};
const receipt=createReceipt(fingerprint,evidence);
const decide=(overrides={})=>decideDeployment({fingerprint,receipt,currentDeployment:evidence,...overrides});
test('identical content and exact current successful deployment may skip',()=>{
 assert.equal(decide().status,'SKIP_UNCHANGED');
});
test('changed content or counts require deployment',()=>{
 for(const change of [{sha256:'c'.repeat(64)},{files:13},{bytes:101}])
  assert.equal(decide({fingerprint:{...fingerprint,...change}}).status,'DEPLOY_REQUIRED');
});
test('missing or invalid receipt cannot skip',()=>{
 for(const value of [null,{}, {...receipt,schema_version:2},{...receipt,evidence:{...evidence,state:'failure'}}])
  assert.equal(decide({receipt:value}).status,'DEPLOY_REQUIRED');
});
test('current deployment must exist and match all identity fields',()=>{
 assert.equal(decide({currentDeployment:null}).status,'DEPLOY_REQUIRED');
 for(const change of [{deployment_id:'124'},{run_id:'457'},{run_attempt:'2'},{repository:'other/repo'},{environment:'other'},{source_commit:'c'.repeat(40)}])
  assert.equal(decide({currentDeployment:{...evidence,...change}}).status,'DEPLOY_REQUIRED');
});
test('failed, cancelled, pending and inactive deployments never skip',()=>{
 for(const state of ['failure','cancelled','pending','inactive','in_progress','error'])
  assert.equal(decide({currentDeployment:{...evidence,state}}).status,'DEPLOY_REQUIRED');
});
test('manual force bypasses deduplication',()=>{
 assert.deepEqual(decide({force:true}),{status:'DEPLOY_REQUIRED',reason:'forced'});
});
test('invalid fingerprint or unsuccessful evidence cannot create receipt',()=>{
 assert.throws(()=>createReceipt({...fingerprint,sha256:'bad'},evidence));
 assert.throws(()=>createReceipt(fingerprint,{...evidence,state:'pending'}));
 assert.throws(()=>decide({fingerprint:{...fingerprint,files:0}}));
});
