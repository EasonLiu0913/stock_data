'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {verifyPreserved}=require('../scripts/verify_preserved_prediction_revisions');
const date='20261209',head='a'.repeat(40),commit='b'.repeat(40);
function fixture(over={}){
 const calls=[];
 const evidence=version=>({forecast_date:date,version,source_commit:commit,prediction_allowed:null,publication_verified:false});
 const git=(cmd,args)=>{
  calls.push(args);
  const version=args.join(' ').includes('data_predictions_v2/')||args.join(' ').includes('/v2/')?'v2':'v1';
  switch(args[0]){
   case 'rev-parse':return args[1]==='HEAD'?head:(over.remote||head);
   case 'ls-tree':return over.empty?.includes(version)?'':(version==='v1'?'data_predictions/':'data_predictions_v2/')+date+'/manifest.json';
   case 'log':return over.commit===undefined?commit:over.commit;
   case 'diff':return over.diff||'';
   case 'merge-base':if(over.notAncestor)throw Error('not ancestor');return '';
   case 'show':if(over.missing===version)throw Error('missing receipt');return over.invalidJson?'invalid':JSON.stringify({...evidence(version),recorded_by_run:over.runId||'123:1',...(over.tamper||{})});
   default:throw Error('unexpected git command');
  }
 };
 return {calls,args:{date,git,read:({version})=>evidence(version)}};
}
test('both existing revisions are verified from same exact main',()=>{
 const f=fixture(),r=verifyPreserved(f.args);
 assert.equal(r.status,'PRESERVATION_VERIFIED');assert.equal(r.checked_main,head);
 assert.deepEqual(r.results.map(x=>x.status),['PRESERVED','PRESERVED']);
 assert.equal(r.results[0].receiptPath,'runtime/prediction-revisions/'+date+'/v1/'+commit+'.json');
 assert.equal(r.results[1].receiptPath,'runtime/prediction-revisions/'+date+'/v2/'+commit+'.json');
});
test('no artifact on either version permits initial generation',()=>assert.deepEqual(verifyPreserved(fixture({empty:['v1','v2']}).args).results.map(x=>x.status),['NO_ARTIFACT','NO_ARTIFACT']));
test('only V1 exists and must be preserved',()=>assert.deepEqual(verifyPreserved(fixture({empty:['v2']}).args).results.map(x=>x.status),['PRESERVED','NO_ARTIFACT']));
test('only V2 exists and must be preserved',()=>assert.deepEqual(verifyPreserved(fixture({empty:['v1']}).args).results.map(x=>x.status),['NO_ARTIFACT','PRESERVED']));
for(const [name,over,pattern] of [
 ['remote advanced',{remote:'c'.repeat(40)},/exact current main/],
 ['missing artifact commit',{commit:''},/Missing artifact commit/],
 ['changed report',{diff:'data_predictions/'+date+'/2330.json'},/Artifact changed/],
 ['unreachable commit',{notAncestor:true},/not ancestor/],
 ['missing V1 receipt',{missing:'v1'},/missing receipt/],
 ['missing V2 receipt',{missing:'v2'},/missing receipt/],
 ['invalid run identity',{runId:'bad'},/Invalid receipt run identity/],
 ['tampered receipt',{tamper:{prediction_allowed:true}},/Receipt evidence mismatch/],
 ['corrupt receipt',{invalidJson:true},/JSON|Unexpected/]
])test(name+' blocks update',()=>assert.throws(()=>verifyPreserved(fixture(over).args),pattern));
test('invalid date blocks git operations',()=>{const f=fixture();assert.throws(()=>verifyPreserved({...f.args,date:'20260230'}));assert.equal(f.calls.length,0);});
test('original committed evidence failure propagates',()=>assert.throws(()=>verifyPreserved({...fixture().args,read:()=>{throw Error('invalid source evidence');}}),/invalid source evidence/));
