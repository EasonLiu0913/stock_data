'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {readLatestDeployment}=require('../scripts/pages_deployment_api');
const deployment={id:42,environment:'github-pages',sha:'a'.repeat(40)};
const success={id:99,state:'success',log_url:'https://github.com/owner/repo/actions/runs/123'};
function fixture(responses){
 const calls=[];
 const fetchImpl=async(url,options)=>{
  calls.push({url,options});
  const next=responses.shift();
  if(next instanceof Error) throw next;
  return {ok:!next?.http,status:next?.http||200,json:async()=>next};
 };
 return {calls,run:()=>readLatestDeployment({repository:'owner/repo',token:'fixture-token',fetchImpl})};
}
test('observes successful latest deployment without inventing source identity',async()=>{
 const f=fixture([[deployment],[success],[deployment]]);
 const result=await f.run();
 assert.equal(result.status,'OBSERVED_SUCCESS');
 assert.equal(result.deployment_id,'42');
 assert.equal(result.trigger_sha,deployment.sha);
 assert.equal(result.source_commit,undefined);
 assert.equal(result.run_attempt,undefined);
 assert.equal(f.calls.length,3);
 assert.match(f.calls[1].url,/deployments\/42\/statuses/);
 assert.equal(f.calls[0].options.redirect,'error');
});
test('no deployment or malformed deployment is unverified',async()=>{
 for(const rows of [[],null,[{...deployment,id:0}],[{...deployment,environment:'other'}]]){
  assert.equal((await fixture([rows]).run()).status,'UNVERIFIED');
 }
});
test('latest non-success status cannot use an older success',async()=>{
 for(const state of ['pending','failure','inactive','in_progress','error']){
  assert.equal((await fixture([[deployment],[{state},success]]).run()).status,'UNVERIFIED');
 }
});
test('concurrent newer deployment invalidates observation',async()=>{
 const result=await fixture([[deployment],[success],[{...deployment,id:43}]]).run();
 assert.equal(result.reason,'deployment_changed');
});
test('API errors, permission errors and invalid responses are unverified',async()=>{
 for(const response of [new Error('network'),{http:403},{http:429},{http:500}]){
  assert.deepEqual(await fixture([response]).run(),{status:'UNVERIFIED',reason:'api_unavailable'});
 }
});
test('missing token prevents API calls',async()=>{
 const result=await readLatestDeployment({repository:'owner/repo',fetchImpl:()=>{throw Error('unexpected call')}});
 assert.equal(result.reason,'missing_token');
});
test('invalid repository rejected before requests',async()=>{
 await assert.rejects(readLatestDeployment({repository:'owner/repo?x=1',token:'fixture'}),/Invalid repository/);
});
