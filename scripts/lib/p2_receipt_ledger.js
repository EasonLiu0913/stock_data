'use strict';
const {execFileSync}=require('node:child_process');
const {receiptKey,createReceipt,receiptDecision}=require('./p2_dispatch_receipt');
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
module.exports={ROOT,receiptPath,readReceipt,inspectCandidate,remoteHead};
