'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {fingerprintCandidateTree,INPUT_PATHS}=require('../scripts/audit_delayed_prediction_inputs');
test('candidate tree pins all committed model inputs and survives subsequent changes',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'pit-tree-'));
 const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 try{
  git('init');git('config','user.name','PIT test');git('config','user.email','pit@example.invalid');
  fs.writeFileSync(path.join(root,'input.json'),'{"value":1}');
  git('add','.');git('commit','-m','initial inputs');
  const anchor=git('rev-parse','HEAD'),original=fingerprintCandidateTree(anchor,root);
  assert.match(original.tree_sha,/^[a-f0-9]{40}$/);
  assert.match(original.sha256,/^[a-f0-9]{64}$/);
  fs.writeFileSync(path.join(root,'input.json'),'{"value":2}');
  assert.deepEqual(fingerprintCandidateTree(anchor,root),original);
  git('add','.');git('commit','-m','updated inputs');
  assert.notEqual(fingerprintCandidateTree('HEAD',root).sha256,original.sha256);
  assert.deepEqual(fingerprintCandidateTree(anchor,root),original);
  assert.throws(()=>fingerprintCandidateTree('missing-ref',root));
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('candidate inventory includes model code, dependencies and market inputs',()=>{
 for(const p of ['scripts','config','package.json','package-lock.json','data_market_environment','data_taifex_major_institutional_traders_futures_contracts'])assert.ok(INPUT_PATHS.includes(p),p);
});
