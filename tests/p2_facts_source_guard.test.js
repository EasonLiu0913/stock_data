'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {factsPaths,verifyFactsReceipt,WORKFLOW}=require('../scripts/lib/p2_facts_source_guard');
const {sourceFingerprint,createReceipt,transition,saveReceipt}=require('../scripts/lib/p2_dispatch_receipt');
const {ROOT}=require('../scripts/lib/p2_receipt_ledger');
const d='20261203',list={target_date:d,previous_date:'20261202',stocks:[]};
test('Facts manifest has 15 unique direct and indirect dependencies',()=>{const p=factsPaths(d,list);assert.equal(p.length,15);assert.equal(new Set(p).size,15);assert.ok(p.includes('config/daily-gainers-theme-taxonomy.json'));assert.ok(p.includes('scripts/lib/daily_gainers_ai_contract.js'));});
test('invalid dates or nonprevious SMA dates rejected',()=>{assert.throws(()=>factsPaths('20260230',{...list,target_date:'20260230'}));assert.throws(()=>factsPaths(d,{...list,previous_date:d}));});
function fixture(fn){
 const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'p2-facts-guard-'));
 const git=args=>execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 try{
  git(['init','-b','main']);git(['config','user.email','ci@example.invalid']);git(['config','user.name','CI']);
  const files=factsPaths(d,list);
  for(const f of files){const dest=path.join(cwd,f);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,f===files[0]?JSON.stringify(list):'{}\n');}
  git(['add','.']);git(['commit','-m','sources']);
  const evidence=sourceFingerprint(files,git(['rev-parse','HEAD']),{git});
  const reserved=createReceipt({workflow:WORKFLOW,date:d},evidence);
  const write=record=>{saveReceipt(path.join(cwd,ROOT),record);git(['add',ROOT]);git(['commit','-m','receipt']);};
  fn({cwd,git,files,reserved,write});
 }finally{fs.rmSync(cwd,{recursive:true,force:true})}
}
test('unclaimed reservation and wrong run rejected',()=>fixture(({cwd,reserved,write})=>{write(reserved);assert.throws(()=>verifyFactsReceipt(reserved.key,d,{cwd,runId:123}),/not bound/);write(transition(reserved,'QUEUED',{runId:123}));assert.throws(()=>verifyFactsReceipt(reserved.key,d,{cwd,runId:456}),/not bound/);}));
test('bound run accepts exact sources after unrelated commit',()=>fixture(({cwd,git,reserved,write})=>{write(transition(reserved,'QUEUED',{runId:123}));git(['commit','--allow-empty','-m','unrelated']);assert.equal(verifyFactsReceipt(reserved.key,d,{cwd,runId:123}).source_count,15);}));
test('committed changed source invalidates receipt',()=>fixture(({cwd,git,files,reserved,write})=>{write(transition(reserved,'QUEUED',{runId:123}));fs.writeFileSync(path.join(cwd,files[1]),'changed');git(['add',files[1]]);git(['commit','-m','changed']);assert.throws(()=>verifyFactsReceipt(reserved.key,d,{cwd,runId:123}),/fingerprint mismatch/);}));
test('dirty source invalidates receipt before publication',()=>fixture(({cwd,files,reserved,write})=>{write(transition(reserved,'QUEUED',{runId:123}));fs.writeFileSync(path.join(cwd,files[1]),'dirty');assert.throws(()=>verifyFactsReceipt(reserved.key,d,{cwd,runId:123}),/working tree differs/);}));
