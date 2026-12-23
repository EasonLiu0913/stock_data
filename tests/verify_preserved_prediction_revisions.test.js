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
  const version=args.join(' ').includes('data_predictions_v2/')||(/\/v2(?:\/|$)/.test(args.join(' ')))?'v2':'v1';
  switch(args[0]){
   case 'rev-parse':return args[1]==='HEAD'?head:(over.remote||head);
   case 'ls-tree':{
    if(args.at(-1).startsWith('runtime/prediction-derived-revisions/'))return '';
    if(args.at(-1).startsWith('runtime/prediction-revisions/')){
     if(over.missing===version||over.commit==='')return '';
     return (over.candidates||[commit]).map(k=>args.at(-1)+'/'+k+'.json').join('\n');
    }
    return over.empty?.includes(version)?'':(version==='v1'?'data_predictions/':'data_predictions_v2/')+date+'/manifest.json';
   }
   case 'diff':return over.changedCommits?.includes(args[3])?args.at(-1)+'/2330.json':over.diff||'';
   case 'merge-base':if(over.notAncestor)throw Error('not ancestor');return '';
   case 'show':if(args[1].endsWith('/replay-v2.json'))return JSON.stringify({replay_version:'2.0.0-experimental',prediction_date:'2026-12-09',actual_trade_date:over.replayDate||'2026-12-09'});if(over.missing===version)throw Error('missing receipt');return over.invalidJson?'invalid':JSON.stringify({...evidence(version),recorded_by_run:over.runId||'123:1',...(over.tamper||{})});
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
 ['missing artifact commit',{commit:''},/No matching preserved prediction artifact/],
 ['changed report',{diff:'data_predictions/'+date+'/2330.json'},/No matching preserved prediction artifact/],
 ['unreachable commit',{notAncestor:true},/not ancestor/],
 ['missing V1 receipt',{missing:'v1'},/No matching preserved prediction artifact/],
 ['missing V2 receipt',{missing:'v2'},/No matching preserved prediction artifact/],
 ['invalid run identity',{runId:'bad'},/Invalid receipt run identity/],
 ['tampered receipt',{tamper:{prediction_allowed:true}},/Receipt evidence mismatch/],
 ['corrupt receipt',{invalidJson:true},/JSON|Unexpected/]
])test(name+' blocks update',()=>assert.throws(()=>verifyPreserved(fixture(over).args),pattern));
test('invalid date blocks git operations',()=>{const f=fixture();assert.throws(()=>verifyPreserved({...f.args,date:'20260230'}));assert.equal(f.calls.length,0);});
test('original committed evidence failure propagates',()=>assert.throws(()=>verifyPreserved({...fixture().args,read:()=>{throw Error('invalid source evidence');}}),/invalid source evidence/));

test('environment replacement does not invalidate unchanged original prediction directory',()=>{
 const f=fixture(),r=verifyPreserved(f.args);
 assert.equal(r.results[0].commit,commit);
 assert.equal(r.results[1].commit,commit);
 assert.ok(f.calls.filter(a=>a[0]==='diff').every(a=>a.length===7&&a[1]==='--no-renames'&&a[2]==='--name-only'&&!a.join(' ').includes('data_market_environment')));
});
test('older nonmatching revision skipped; matching committed revision used',()=>{
 const older='0'.repeat(40),f=fixture({candidates:[older,commit],changedCommits:[older]});
 assert.deepEqual(verifyPreserved(f.args).results.map(r=>r.commit),[commit,commit]);
 assert.ok(f.calls.filter(a=>a[0]==='show').every(a=>!a[1].includes(older)));
});
test('all existing revisions mismatch current prediction directory blocks refresh',()=>{
 const older='0'.repeat(40);
 assert.throws(()=>verifyPreserved(fixture({candidates:[older,commit],changedCommits:[older,commit]}).args),/No matching preserved prediction artifact/);
});
test('malformed receipt filename blocks refresh',()=>assert.throws(()=>verifyPreserved(fixture({candidates:['bad']}).args),/Invalid receipt path/));

test('V2 replay outputs preserve the original-forecast receipt without hiding edits',()=>{const prefix='data_predictions_v2/'+date+'/';const good=fixture({empty:['v1'],diff:prefix+'replay-v2.json'});assert.equal(verifyPreserved(good.args).results[1].status,'PRESERVED');assert.throws(()=>verifyPreserved(fixture({empty:['v1'],diff:prefix+'replay-v2.json',replayDate:'2026-12-10'}).args),/Invalid replay artifact identity/);assert.throws(()=>verifyPreserved(fixture({empty:['v1'],diff:prefix+'replay-v2.json\n'+prefix+'2330.json'}).args),/No matching preserved/);});
