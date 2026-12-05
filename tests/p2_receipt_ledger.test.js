'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {sourceFingerprint,receiptKey,createReceipt,saveReceipt}=require('../scripts/lib/p2_dispatch_receipt');
const {ROOT,readReceipt,inspectCandidate,receiptPath,remoteHead}=require('../scripts/lib/p2_receipt_ledger');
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
