'use strict';
const {execFileSync}=require('node:child_process');
function verifyObservation({audit,run,repository}){
 const anchor=audit?.pre_cutoff_anchor;
 const date=audit?.forecast_date;
 if(!/^20\d{6}$/.test(date||'')||!/^[a-f0-9]{40}$/.test(anchor||''))throw Error('Invalid audit identity');
 const cutoff=Date.parse(date.slice(0,4)+'-'+date.slice(4,6)+'-'+date.slice(6)+'T09:00:00+08:00');
 const observed=Date.parse(run?.created_at);
 if(!Number.isFinite(cutoff)||Date.parse(audit.decision_cutoff)!==cutoff||
    !Number.isFinite(observed)||observed>=cutoff||run.head_sha!==anchor||
    run.head_branch!=='main'||run.repository?.full_name!==repository||
    !Number.isSafeInteger(run.id)||run.id<=0)throw Error('GitHub observation does not establish pre-cutoff anchor');
 return {schema_version:1,forecast_date:date,decision_cutoff:audit.decision_cutoff,pre_cutoff_anchor:anchor,observation_run_id:run.id,observed_at:run.created_at,repository,anchor_observed_before_cutoff:true,full_model_input_closure_verified:false,prediction_allowed:false};
}
function main(){
 const fs=require('node:fs');
 const audit=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
 const repository=process.env.GITHUB_REPOSITORY;
 if(!/^[\w.-]+\/[\w.-]+$/.test(repository||''))throw Error('Repository required');
 const anchor=audit.pre_cutoff_anchor;
 if(!/^[a-f0-9]{40}$/.test(anchor||''))throw Error('Invalid anchor');
 execFileSync('git',['merge-base','--is-ancestor',anchor,'HEAD']);
 const result=JSON.parse(execFileSync('gh',['api','/repos/'+repository+'/actions/runs?head_sha='+anchor+'&per_page=100'],{encoding:'utf8',maxBuffer:16*1024*1024}));
 const candidates=result.workflow_runs.filter(run=>run.head_sha===anchor&&run.head_branch==='main').sort((a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at));
 for(const run of candidates){try{const receipt=verifyObservation({audit,run,repository});console.log(JSON.stringify(receipt,null,2));return;}catch{}}
 throw Error('No independently observed pre-cutoff anchor found in first 100 matching runs');
}
if(require.main===module){try{main();}catch(e){console.error(e.message);process.exitCode=1;}}
module.exports={verifyObservation};
