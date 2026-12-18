'use strict';
// Validate a detached, never-published pair. No refs or worktree writes here.
// A separate protected publisher must persist the exact proof and CAS main.
const {execFileSync}=require('node:child_process');
const {parseDate}=require('./lib/twse_trading_day');
const {readCommittedDelayedReceipt}=require('./prediction_revision_receipt');
const SHA=/^[a-f0-9]{40}$/;
const report=/^\d{4,6}\.json$/;
const metadata=['manifest.json','prediction-data-readiness.json','generation-status.txt'];
function planAuthorizedDelayedPair({date,baseCommit,candidateCommit,authorizations,publicKey,git=execFileSync,now=Date.now()}){
 parseDate(date);
 if(!SHA.test(baseCommit||'')||!SHA.test(candidateCommit||'')||baseCommit===candidateCommit)throw Error('Invalid detached candidate or base commit');
 if(!publicKey||!authorizations?.v1||!authorizations?.v2)throw Error('Both independent authorizations and trust key required');
 const run=args=>String(git('git',args,{encoding:'utf8',maxBuffer:32*1024*1024}));
 const parents=run(['rev-list','--parents','-n','1',candidateCommit]).trim().split(/\s+/);
 if(parents.length!==2||parents[0]!==candidateCommit||parents[1]!==baseCommit)throw Error('Candidate must have exactly the expected main parent');
 const main=run(['ls-remote','--refs','origin','refs/heads/main']).trim();
 if(main!==baseCommit+'\trefs/heads/main')throw Error('Remote main moved or is unavailable');
 const prefixes=['data_predictions/'+date+'/','data_predictions_v2/'+date+'/'];
 const downstreamPrefix='data_prediction_analysis/delayed-publication/'+date+'/';
 const downstreamPath=downstreamPrefix+'downstream.json';
 const scopes=[...prefixes,downstreamPrefix];
 if(run(['ls-tree','-r','--name-only','-z',baseCommit,'--',...scopes])!=='')throw Error('Existing target publication cannot be overwritten');
 const tree=run(['ls-tree','-r','-z',candidateCommit,'--',...scopes]).split('\0').filter(Boolean);
 const files=new Set();
 for(const entry of tree){
  const m=/^100644 blob [a-f0-9]{40}\t([^\n\r\t]+)$/.exec(entry);
  if(!m||files.has(m[1]))throw Error('Non-regular or ambiguous candidate file');
  files.add(m[1]);
 }
 const expected=new Set([downstreamPath]);
 const universes=prefixes.map(prefix=>{
  const names=[...files].filter(p=>p.startsWith(prefix)).map(p=>p.slice(prefix.length));
  const stocks=names.filter(n=>report.test(n)).sort();
  if(!stocks.length||!metadata.every(n=>names.includes(n)))throw Error('Incomplete candidate version');
  for(const n of [...metadata,...stocks])expected.add(prefix+n);
  return stocks;
 });
 if(JSON.stringify(universes[0])!==JSON.stringify(universes[1]))throw Error('V1/V2 stock universes differ');
 if(files.size!==expected.size||[...expected].some(p=>!files.has(p)))throw Error('Unapproved candidate tree paths');
 const changes=run(['diff','--name-status','--no-renames','-z',baseCommit,candidateCommit,'--']).split('\0');
 if(changes.pop()!==''||changes.length!==2*expected.size)throw Error('Unapproved candidate diff size');
 const seen=new Set();
 for(let i=0;i<changes.length;i+=2){
  const [status,path]=changes.slice(i,i+2);
  if(status!=='A'||!expected.has(path)||seen.has(path))throw Error('Candidate may only add explicitly authorized new data files');
  seen.add(path);
 }
 const receipts={};
 for(const version of ['v1','v2'])receipts[version]=readCommittedDelayedReceipt({date,version,commit:candidateCommit,authorization:authorizations[version],publicKey,git,now});
 const a=authorizations.v1,b=authorizations.v2;
 for(const k of ['forecast_date','base_trade_date','source_commit','environment_hash','downstream_sha256','pre_cutoff_anchor','decision_cutoff','authority_key_id'])
  if(a[k]!==b[k])throw Error('V1/V2 authorization binding differs: '+k);
 if(receipts.v1.generated_reports!==universes[0].length||receipts.v2.generated_reports!==universes[0].length)throw Error('V1/V2 report count mismatch');
 return {schema_version:1,forecast_date:date,expected_main:baseCommit,candidate_commit:candidateCommit,report_count_per_version:universes[0].length,stock_codes:universes[0].map(n=>n.slice(0,-5)),proof_path:downstreamPrefix+'authorization.json',receipts,authorizations:{v1:a,v2:b},status:'AUTHORIZED_PAIR_PLAN',published:false};
}
module.exports={planAuthorizedDelayedPair};
