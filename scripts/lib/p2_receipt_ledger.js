'use strict';
const {execFileSync}=require('node:child_process');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {receiptKey,createReceipt,receiptDecision,sourceFingerprint,transition,retryReceipt}=require('./p2_dispatch_receipt');
const ROOT='ops/p2-dispatch-receipts';
const hex=/^[a-f0-9]{40}$/;
function git(args,cwd){return execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()}
function remoteHead(cwd){const line=git(['ls-remote','--exit-code','origin','refs/heads/main'],cwd);const sha=line.split(/\s+/)[0];if(!hex.test(sha))throw Error('Invalid remote head');return sha;}
function receiptPath(key){if(!/^[a-f0-9]{64}$/.test(key))throw Error('Invalid receipt key');return ROOT+'/'+key+'.json'}
function readReceipt(key,commit,{cwd,run=git}={}){
  if(!hex.test(commit))throw Error('Invalid ledger commit');
  const file=receiptPath(key);
  const entry=run(['ls-tree','--full-tree',commit,'--',file],cwd);
  if(!entry)return null;
  if(!/^100644 blob [a-f0-9]{40}\t/.test(entry)||entry.split('\t')[1]!==file)throw Error('Invalid ledger tree entry');
  const record=JSON.parse(run(['show',commit+':'+file],cwd));
  if(record.schema_version!==1||record.key!==key||receiptKey(record.workflow,record.target_date,record.source_fingerprint)!==key||!['RESERVED','QUEUED','RUNNING','UNKNOWN','PASS','FAIL'].includes(record.status)||!Number.isInteger(record.attempt)||record.attempt<1||record.attempt>3)throw Error('Invalid ledger record');
  return record;
}
function inspectCandidate(item,{cwd,run=git}={}){
  const key=receiptKey(item.workflow,item.date,item.source_fingerprint);
  if(item.receipt_key!==key)throw Error('Candidate receipt key mismatch');
  // Validate evidence before allowing even a read-only NEW decision.
  createReceipt(item,{source_commit:item.source_commit,sources:item.sources,source_fingerprint:item.source_fingerprint});
  const head=run(['rev-parse','HEAD'],cwd);
  if(head!==item.source_commit)throw Error('Candidate source commit differs from checkout');
  const record=readReceipt(key,head,{cwd,run});
  return {receipt_key:key,ledger_commit:head,receipt_status:record?.status??null,receipt_decision:receiptDecision(record)};
}
// A reservation is a single-file, direct-child commit of the exact planned main.
// Ordinary fast-forward push is the competing-writer gate; never force or rebase.
// The caller must NOT dispatch on any thrown error, including ambiguous network failures.
// This primitive is not wired into the read-only production workflow.
function reserveNewCandidate(item,{cwd=process.cwd(),now=new Date()}={}){
  const expected=item.source_commit;
  const decision=inspectCandidate(item,{cwd});
  if(decision.receipt_decision!=='NEW')throw Error('Receipt not NEW: '+decision.receipt_decision);
  if(remoteHead(cwd)!==expected)throw Error('Remote main changed; replan required');
  const actual=sourceFingerprint(item.sources.map(s=>s.path),expected,{git:args=>git(args,cwd)});
  if(actual.source_fingerprint!==item.source_fingerprint||JSON.stringify(actual.sources)!==JSON.stringify(item.sources))throw Error('Source evidence differs from committed blobs');
  const record=createReceipt(item,actual,now);
  const commit=writeReceiptCommit(record,expected,{cwd});
  return {record,reservation_commit:commit,expected_parent:expected};
}
// Retry only a confirmed failed Facts receipt, retaining the exact source identity.
function reserveFailedCandidate(item,{cwd=process.cwd(),now=new Date(),failure}={}){
 const expected=item.source_commit,decision=inspectCandidate(item,{cwd});
 if(item.workflow!=='analyze-daily-gainers-margin-flow-2200.yml'||decision.receipt_decision!=='RETRY')throw Error('Receipt not eligible for retry');
 if(remoteHead(cwd)!==expected)throw Error('Remote main changed; replan required');
 const record=readReceipt(item.receipt_key,expected,{cwd});
 const proof=record.validator_result;
 if(!proof||proof.status!=='FAIL'||proof.validator!=='p2-facts-run-failure-v1'||!['failure','timed_out'].includes(proof.conclusion)||!Number.isInteger(proof.run_attempt)||proof.run_attempt<1||! /^[1-9]\d*$/.test(String(record.dispatch_run_id??''))||String(proof.run_id)!==String(record.dispatch_run_id)||JSON.stringify(proof)!==JSON.stringify(failure))throw Error('Confirmed failure evidence required');
 const actual=sourceFingerprint(item.sources.map(s=>s.path),expected,{git:args=>git(args,cwd)});
 if(actual.source_fingerprint!==record.source_fingerprint||JSON.stringify(actual.sources)!==JSON.stringify(record.sources)||JSON.stringify(actual.sources)!==JSON.stringify(item.sources))throw Error('Retry source evidence differs');
 const next={...retryReceipt(record,now),source_commit:expected};
 const commit=writeReceiptCommit(next,expected,{cwd});
 return {record:next,reservation_commit:commit,expected_parent:expected};
}
// Internal one-file fast-forward writer; callers validate expected state first.
function writeReceiptCommit(record,expected,{cwd}){
  const file=receiptPath(record.key);
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'p2-reserve-index-'));
  const env={...process.env,GIT_INDEX_FILE:path.join(temp,'index')};
  const isolated=(args,input)=>execFileSync('git',args,{cwd,env,input,encoding:'utf8',stdio:['pipe','pipe','pipe']}).trim();
  let commit;
  try{
    isolated(['read-tree',expected]);
    const blob=isolated(['hash-object','-w','--stdin'],JSON.stringify(record,null,2)+'\n');
    isolated(['update-index','--add','--cacheinfo','100644',blob,file]);
    const tree=isolated(['write-tree']);
    commit=isolated(['commit-tree',tree,'-p',expected,'-m','ops: reserve P2 receipt '+record.key]);
    if(git(['rev-parse',commit+'^'],cwd)!==expected||git(['diff-tree','--no-commit-id','--name-only','-r',commit],cwd)!==file)throw Error('Reservation commit is not isolated');
    if(remoteHead(cwd)!==expected)throw Error('Remote main changed before push; replan required');
    try{
      git(['push','origin',commit+':refs/heads/main'],cwd);
    }catch(error){
      const failure=Error('Reservation push not confirmed; do not dispatch; reconcile remote receipt '+record.key+' (candidate commit '+commit+')');
      failure.cause=error;throw failure;
    }
    // Conservative acknowledgement: if another commit landed immediately, stop and reconcile.
    if(remoteHead(cwd)!==commit)throw Error('Reservation remote acknowledgement changed; do not dispatch; reconcile '+record.key);
    return commit;
  }finally{fs.rmSync(temp,{recursive:true,force:true})}
}
// Bind or advance an existing receipt using the exact expected ledger commit.
// Never silently rebase a stale state or change a run ID. No production caller yet.
function advanceReceipt(key,expected,status,{cwd=process.cwd(),runId,validator,now=new Date()}={}){
  if(!hex.test(expected)||remoteHead(cwd)!==expected)throw Error('Ledger main changed; reconcile required');
  const record=readReceipt(key,expected,{cwd});
  if(!record)throw Error('Missing committed receipt');
  const next=transition(record,status,{runId,validator,now});
  const commit=writeReceiptCommit(next,expected,{cwd});
  return {record:next,ledger_commit:commit,expected_parent:expected};
}
module.exports={ROOT,receiptPath,readReceipt,inspectCandidate,remoteHead,reserveNewCandidate,reserveFailedCandidate,advanceReceipt};
