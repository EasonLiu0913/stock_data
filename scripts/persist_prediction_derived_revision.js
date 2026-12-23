'use strict';
// Persist a verified derived tree using a stable tree-addressed filename.
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {isDeepStrictEqual}=require('node:util');
const {parseDate}=require('./lib/twse_trading_day');
const {buildDerivedEvidence}=require('./prediction_derived_revision_evidence');
function persistDerived({date,sourceCommit,derivedCommit,runId,root=path.resolve(__dirname,'..'),git=execFileSync,build=buildDerivedEvidence}){
 parseDate(date);
 if(!/^\d+:\d+$/.test(runId||''))throw Error('Invalid derived receipt run identity');
 const invoke=(cmd,args,opts)=>git(cmd,args,{...opts,cwd:root});
 const evidence=build({date,sourceCommit,derivedCommit,git:invoke});
 if(evidence.forecast_date!==date||evidence.version!=='v1'||evidence.source_commit!==sourceCommit||evidence.derived_commit!==derivedCommit||! /^[a-f0-9]{40}$/.test(evidence.derived_tree||''))throw Error('Invalid derived evidence identity');
 const relative=path.posix.join('runtime','prediction-derived-revisions',date,sourceCommit,derivedCommit+'.json');
 const file=path.join(root,relative);
 const payload={...evidence,recorded_by_run:runId};
 fs.mkdirSync(path.dirname(file),{recursive:true});
 try{fs.writeFileSync(file,JSON.stringify(payload,null,2)+'\n',{flag:'wx'});return {status:'CREATED',file:relative,receipt:payload};}
 catch(e){if(e.code!=='EEXIST')throw e;
 const existing=JSON.parse(fs.readFileSync(file,'utf8')), {recorded_by_run,...rest}=existing;
 if(!/^\d+:\d+$/.test(recorded_by_run||'')||!isDeepStrictEqual(rest,evidence))throw Error('Conflicting derived revision receipt');
 return {status:'ALREADY_RECORDED',file:relative,receipt:existing};}
}
function findDerived({date,sourceCommit,head,git=execFileSync,build=buildDerivedEvidence}){
 parseDate(date);
 for(const sha of [sourceCommit,head])if(!/^[a-f0-9]{40}$/.test(sha||''))throw Error('Invalid derived lookup identity');
 const run=args=>git('git',args,{encoding:'utf8',maxBuffer:16*1024*1024}).trim();
 const prefix='data_predictions/'+date;
 const dir='runtime/prediction-derived-revisions/'+date+'/'+sourceCommit;
 const candidates=run(['ls-tree','-r','--name-only',head,'--',dir]).split('\n').filter(Boolean);
 for(const file of candidates){
 const commit=file.slice(dir.length+1,-5);
 if(file!==dir+'/'+commit+'.json'||! /^[a-f0-9]{40}$/.test(commit))throw Error('Invalid derived receipt path');
 git('git',['merge-base','--is-ancestor',commit,head],{stdio:'ignore'});
 const changed=run(['diff','--name-only',commit,head,'--',prefix]);
 if(require('./prediction_derived_revision_evidence').withoutVerifiedReplay({date,version:'v1',head,changed,git}))continue;
 const stored=JSON.parse(run(['show',head+':'+file]));
 const {recorded_by_run,...rest}=stored;
 if(!/^\d+:\d+$/.test(recorded_by_run||'')||!isDeepStrictEqual(rest,build({date,sourceCommit,derivedCommit:commit,git})))throw Error('Derived receipt evidence mismatch');
 return {commit,file,evidence:rest};
 }
 return null;
}
if(require.main===module){try{const [date,sourceCommit,derivedCommit]=process.argv.slice(2);console.log(JSON.stringify(persistDerived({date,sourceCommit,derivedCommit,runId:process.env.GITHUB_RUN_ID+':'+process.env.GITHUB_RUN_ATTEMPT})));}catch(e){console.error(e.message);process.exitCode=1;}}
module.exports={persistDerived,findDerived};
