'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {sourceFingerprint,receiptKey,createReceipt,saveReceipt}=require('../scripts/lib/p2_dispatch_receipt');
const {ROOT,readReceipt,inspectCandidate,receiptPath,remoteHead,reserveNewCandidate,reserveFailedCandidate,advanceReceipt}=require('../scripts/lib/p2_receipt_ledger');
function fixture(fn){
 const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'p2-ledger-'));
 const git=args=>execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 try{
 git(['init','-b','main']);git(['config','user.email','ci@example.invalid']);git(['config','user.name','CI']);
 fs.writeFileSync(path.join(cwd,'source.json'),'{}');git(['add','.']);git(['commit','-m','source']);
 const build=()=>{const evidence=sourceFingerprint(['source.json'],git(['rev-parse','HEAD']),{git});const item={workflow:'analyze-daily-gainers-margin-flow-2200.yml',date:'20261203',...evidence};return {...item,receipt_key:receiptKey(item.workflow,item.date,item.source_fingerprint)}};
 fn({cwd,git,build});
 }finally{fs.rmSync(cwd,{recursive:true,force:true})}
}
test('missing receipt at exact checkout is NEW',()=>fixture(({cwd,build})=>assert.equal(inspectCandidate(build(),{cwd}).receipt_decision,'NEW')));
test('committed reservation persists across checkout and blocks unchanged sources',()=>fixture(({cwd,git,build})=>{
 const item=build();saveReceipt(path.join(cwd,ROOT),createReceipt(item,{source_commit:item.source_commit,sources:item.sources,source_fingerprint:item.source_fingerprint}),{create:true});git(['add',ROOT]);git(['commit','-m','reservation']);
 const current=build();assert.equal(current.receipt_key,item.receipt_key);assert.equal(inspectCandidate(current,{cwd}).receipt_decision,'BLOCK');
 fs.writeFileSync(path.join(cwd,'source.json'),'{"updated":true}');git(['add','source.json']);git(['commit','-m','update']);
 assert.equal(inspectCandidate(build(),{cwd}).receipt_decision,'NEW');
}));
test('stale checkout cannot inspect candidate',()=>fixture(({cwd,git,build})=>{const item=build();git(['commit','--allow-empty','-m','new head']);assert.throws(()=>inspectCandidate(item,{cwd}),/differs from checkout/)}));
test('malformed ledger entry fails closed',()=>fixture(({cwd,git,build})=>{const item=build(),file=path.join(cwd,receiptPath(item.receipt_key));fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,'{}');git(['add',ROOT]);git(['commit','-m','bad']);assert.throws(()=>inspectCandidate(build(),{cwd}),/Invalid ledger record/)}));
test('path traversal and unavailable commit are rejected',()=>fixture(({cwd})=>{assert.throws(()=>receiptPath('../test'));assert.throws(()=>readReceipt('a'.repeat(64),'b'.repeat(40),{cwd}))}));

// Use a bare local origin and two independent clones. No network or production writes.
function remoteFixture(fn){
 fixture(({cwd,git,build})=>{
  const sandbox=fs.mkdtempSync(path.join(os.tmpdir(),'p2-reserve-remote-'));
  const origin=path.join(sandbox,'origin.git'),second=path.join(sandbox,'second');
  try{
   git(['init','--bare','-b','main',origin]);git(['remote','add','origin',origin]);git(['push','origin','main']);
   git(['clone',origin,second]);
   const other=args=>execFileSync('git',args,{cwd:second,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
   other(['config','user.email','ci@example.invalid']);other(['config','user.name','CI']);
   fn({cwd,git,build,origin,second,other});
  }finally{fs.rmSync(sandbox,{recursive:true,force:true})}
 });
}
test('reservation writes exactly one receipt on remote main, leaving checkout clean',()=>remoteFixture(({cwd,git,build})=>{
 const item=build(),result=reserveNewCandidate(item,{cwd});
 assert.equal(remoteHead(cwd),result.reservation_commit);
 assert.equal(result.expected_parent,item.source_commit);
 assert.equal(git(['status','--porcelain']),'');
 assert.equal(git(['rev-parse','HEAD']),item.source_commit);
 assert.equal(readReceipt(item.receipt_key,result.reservation_commit,{cwd}).status,'RESERVED');
 assert.equal(git(['diff-tree','--no-commit-id','--name-only','-r',result.reservation_commit]),receiptPath(item.receipt_key));
}));
test('two runners with same base cannot both reserve; second must replan',()=>remoteFixture(({cwd,build,second,other})=>{
 const item=build();reserveNewCandidate(item,{cwd});
 assert.throws(()=>reserveNewCandidate(item,{cwd:second}),/Remote main changed/);
 other(['pull','--ff-only','origin','main']);
 const evidence=sourceFingerprint(['source.json'],other(['rev-parse','HEAD']),{git:other});
 const next={...item,...evidence};
 assert.equal(inspectCandidate(next,{cwd:second}).receipt_decision,'BLOCK');
 assert.throws(()=>reserveNewCandidate(next,{cwd:second}),/Receipt not NEW/);
}));
test('unrelated concurrent main advance rejects stale reservation',()=>remoteFixture(({cwd,build,other})=>{
 const item=build();other(['commit','--allow-empty','-m','concurrent change']);other(['push','origin','main']);
 assert.throws(()=>reserveNewCandidate(item,{cwd}),/Remote main changed/);
}));
test('forged source blob manifest cannot obtain reservation',()=>remoteFixture(({cwd,build,git})=>{
 const item=build();
 const fake=sourceFingerprint(['source.json'],item.source_commit,{git:args=>args[0]==='cat-file'?'blob':'f'.repeat(40)});
 const forged={...item,...fake,receipt_key:receiptKey(item.workflow,item.date,fake.source_fingerprint)};
 assert.throws(()=>reserveNewCandidate(forged,{cwd}),/Source evidence differs/);
 assert.equal(remoteHead(cwd),item.source_commit);
}));
test('remote rejection during push fails closed with no receipt',()=>remoteFixture(({cwd,build,origin})=>{
 const item=build(),hook=path.join(origin,'hooks','pre-receive');
 fs.writeFileSync(hook,'#!/bin/sh\nexit 1\n',{mode:0o755});
 assert.throws(()=>reserveNewCandidate(item,{cwd}),/Reservation push not confirmed/);
 assert.equal(remoteHead(cwd),item.source_commit);
}));

test('CAS binds run ID and advances a committed receipt',()=>remoteFixture(({cwd,build})=>{
 const item=build(),r=reserveNewCandidate(item,{cwd});
 const q=advanceReceipt(item.receipt_key,r.reservation_commit,'QUEUED',{cwd,runId:123});
 assert.equal(readReceipt(item.receipt_key,q.ledger_commit,{cwd}).dispatch_run_id,123);
 const running=advanceReceipt(item.receipt_key,q.ledger_commit,'RUNNING',{cwd,runId:123});
 assert.equal(running.record.status,'RUNNING');
 assert.equal(remoteHead(cwd),running.ledger_commit);
}));
test('stale state CAS cannot overwrite run binding',()=>remoteFixture(({cwd,build,second,other})=>{
 const item=build(),r=reserveNewCandidate(item,{cwd});
 other(['fetch','origin','main']);
 advanceReceipt(item.receipt_key,r.reservation_commit,'QUEUED',{cwd,runId:123});
 assert.throws(()=>advanceReceipt(item.receipt_key,r.reservation_commit,'QUEUED',{cwd:second,runId:456}),/Ledger main changed/);
}));
test('bound run cannot be replaced and PASS needs validator evidence',()=>remoteFixture(({cwd,build})=>{
 const item=build(),r=reserveNewCandidate(item,{cwd});
 const q=advanceReceipt(item.receipt_key,r.reservation_commit,'QUEUED',{cwd,runId:123});
 assert.throws(()=>advanceReceipt(item.receipt_key,q.ledger_commit,'RUNNING',{cwd,runId:456}),/Run ID cannot change/);
 assert.throws(()=>advanceReceipt(item.receipt_key,q.ledger_commit,'PASS',{cwd}),/Validator PASS/);
 assert.equal(remoteHead(cwd),q.ledger_commit);
}));
test('ambiguous dispatch can be recorded UNKNOWN and blocks new reservations',()=>remoteFixture(({cwd,git,build})=>{
 const item=build(),r=reserveNewCandidate(item,{cwd});
 const u=advanceReceipt(item.receipt_key,r.reservation_commit,'UNKNOWN',{cwd});
 git(['pull','--ff-only','origin','main']);
 assert.equal(inspectCandidate(build(),{cwd}).receipt_decision,'BLOCK');
 assert.equal(u.record.dispatch_run_id,null);
}));

test('confirmed FAIL retry preserves history and uses exact main CAS',()=>remoteFixture(({cwd,git,build})=>{
 const item=build(),r=reserveNewCandidate(item,{cwd});
 const q=advanceReceipt(item.receipt_key,r.reservation_commit,'QUEUED',{cwd,runId:123});
 const proof={status:'FAIL',validator:'p2-facts-run-failure-v1',run_id:'123',run_attempt:1,conclusion:'failure'};
 advanceReceipt(item.receipt_key,q.ledger_commit,'FAIL',{cwd,validator:proof});
 git(['pull','--ff-only','origin','main']);
 const next=build();assert.throws(()=>reserveFailedCandidate(next,{cwd,failure:{...proof,run_attempt:2}}),/Confirmed failure evidence/);
 const retry=reserveFailedCandidate(next,{cwd,failure:proof});
 assert.equal(retry.record.attempt,2);assert.equal(retry.record.status,'RESERVED');assert.equal(retry.record.dispatch_run_id,null);
 assert.equal(retry.record.previous_attempts[0].run_id,123);
 assert.equal(remoteHead(cwd),retry.reservation_commit);
 assert.throws(()=>reserveFailedCandidate(next,{cwd,failure:proof}),/Remote main changed/);
}));
test('UNKNOWN cannot obtain retry reservation',()=>remoteFixture(({cwd,git,build})=>{
 const item=build(),r=reserveNewCandidate(item,{cwd});advanceReceipt(item.receipt_key,r.reservation_commit,'UNKNOWN',{cwd});git(['pull','--ff-only','origin','main']);
 assert.throws(()=>reserveFailedCandidate(build(),{cwd}),/not eligible/);
}));
