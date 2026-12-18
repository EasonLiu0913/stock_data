'use strict';
// Protected caller supplies the independently provisioned public key and signatures.
// No automatic execution; no checkout, branch creation, or changes to the real index.
const {execFileSync}=require('node:child_process');
const {mkdtempSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {planAuthorizedDelayedPair}=require('./plan_authorized_delayed_pair');
const SHA=/^[a-f0-9]{40}$/;
function publishAuthorizedDelayedPair({apply=false,git=execFileSync,...args}){
 if(typeof apply!=='boolean')throw Error('Explicit boolean apply required');
 // Disallow local replace refs for both signed object validation and publication.
 const env={...process.env,GIT_NO_REPLACE_OBJECTS:'1'};
 const safeGit=(cmd,argv,opts={})=>git(cmd,argv,{...opts,env:{...env,...opts.env,GIT_NO_REPLACE_OBJECTS:'1'}});
 const plan=planAuthorizedDelayedPair({...args,git:safeGit});
 if(!apply)return plan;
 const {candidate_commit:candidate,expected_main:base,proof_path:path}=plan;
 const proof={schema_version:1,publication_status:'DELAYED_PREOPEN',forecast_date:plan.forecast_date,expected_main:base,candidate_commit:candidate,report_count_per_version:plan.report_count_per_version,stock_codes:plan.stock_codes,receipts:plan.receipts,authorizations:plan.authorizations};
 const bytes=JSON.stringify(proof,null,2)+'\n';
 const run=(argv,opts={})=>String(safeGit('git',argv,{encoding:'utf8',maxBuffer:32*1024*1024,...opts}));
 const object=(argv,opts)=>{const sha=run(argv,opts).trim();if(!SHA.test(sha))throw Error('Invalid Git object id');return sha;};
 const dir=mkdtempSync(join(tmpdir(),'delayed-publication-'));
 try{
  const indexEnv={...env,GIT_INDEX_FILE:join(dir,'index')};
  run(['read-tree',candidate],{env:indexEnv});
  const blob=object(['hash-object','-w','--stdin'],{input:bytes});
  run(['update-index','--add','--cacheinfo','100644,'+blob+','+path],{env:indexEnv});
  const tree=object(['write-tree'],{env:indexEnv});
  const final=object(['commit-tree',tree,'-p',candidate,'-m','Publish authorized delayed V1/V2 pair '+plan.forecast_date]);
  if(run(['rev-list','--parents','-n','1',final]).trim()!==final+' '+candidate)throw Error('Publication commit parent mismatch');
  if(run(['diff','--name-status','--no-renames','-z',candidate,final,'--'])!=='A\0'+path+'\0')throw Error('Publication commit must only add authorization proof');
  if(run(['ls-tree',final,'--',path]).trim()!=='100644 blob '+blob+'\t'+path||run(['show',final+':'+path])!==bytes)throw Error('Publication proof bytes mismatch');
  // The exact two-parent chain was verified: base -> candidate -> final.
  // The explicit lease is a CAS guard, not permission to rewrite history.
  // A changed remote main aborts; no rebase, retry, or unconditional force.
  if(run(['ls-remote','--refs','origin','refs/heads/main']).trim()!==base+'\trefs/heads/main')throw Error('Remote main moved before publication');
  run(['push','--atomic','--no-follow-tags','--recurse-submodules=no','--force-with-lease=refs/heads/main:'+base,'origin',final+':refs/heads/main']);
  return {...plan,status:'PUBLISHED_AUTHORIZED_PAIR',published:true,publication_commit:final};
 }finally{rmSync(dir,{recursive:true,force:true});}
}
module.exports={publishAuthorizedDelayedPair};
