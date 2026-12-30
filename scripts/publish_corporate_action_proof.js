'use strict';
const fs=require('node:fs');
const path=require('node:path');
const cp=require('node:child_process');
const corp=require('./lib/twse_corporate_actions');
function assert(ok,why){if(!ok)throw Error(why)}
const sha=x=>/^[a-f0-9]{40}$/.test(x||'');
function buildProof({date,commit,blob,receipt,run,attempt,jobs,history,checkedAt,existing}){
  assert(!corp.validateDailyReceipt(receipt,date).errors.length,'invalid receipt');
  assert(sha(commit)&&sha(blob),'invalid producer hashes');
  assert(String(receipt.latest.run_id)===String(run.id)&&String(receipt.latest.run_attempt)===String(attempt)&&Number(run.run_attempt)===Number(attempt)&&run.head_branch==='main'&&String(run.path).split('@')[0]==='.github/workflows/'+corp.WORKFLOW,'run/attempt mismatch');
  const job=jobs.filter(j=>j.name==='collect'&&j.status==='completed'&&j.conclusion==='success'&&String(j.run_id)===String(run.id)&&j.steps?.some(s=>s.name==='Commit immutable capture and refreshed registry'&&s.conclusion==='success'));
  assert(job.length===1&&job[0].id,'successful collector job not proven');
  assert(history[0]?.sha===commit&&history[0]?.commit?.message==='data: collect TWSE corporate action registry evidence'&&history[0]?.author?.login==='github-actions[bot]'&&history[0]?.commit?.committer?.date,'main path producer mismatch');
  const committedAt=history[0].commit.committer.date;
  assert(Date.parse(committedAt)>=Date.parse(receipt.latest.started_at)&&Date.parse(committedAt)<=Date.parse(checkedAt),'producer timestamp mismatch');
  const prior=existing||{schema_version:1,date,records:{}};
  assert(prior.schema_version===1&&prior.date===date&&prior.records&&typeof prior.records==='object'&&!Array.isArray(prior.records),'invalid existing proof archive');
  const record={id:'X-11',path:corp.dayPath(date),blob_sha:blob,commit,committed_at:committedAt,run_id:run.id,job_id:job[0].id,job_conclusion:'success',run_conclusion:run.conclusion||run.status,proof:'exact_main_push'};
  return {...prior,checked_at:checkedAt,records:{...prior.records,'X-11':record}};
}
async function main(){
  const {GITHUB_REPOSITORY:repo,GITHUB_TOKEN:token,GITHUB_RUN_ID:runId,GITHUB_RUN_ATTEMPT:attempt,PRODUCER_DATE:date,PRODUCER_COMMIT:commit,PRODUCER_BLOB:blob}=process.env;
  assert(repo&&token&&runId&&attempt&&corp.validDate(date),'missing proof inputs');
  const p=corp.dayPath(date);const actual=cp.execFileSync('git',['rev-parse','HEAD:'+p],{encoding:'utf8'}).trim();
  assert(actual===blob,'main receipt has changed; do not publish stale proof');
  const api=async suffix=>{const r=await fetch('https://api.github.com/repos/'+repo+suffix,{headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'stock-data-corporate-action-proof'},signal:AbortSignal.timeout(15000)});assert(r.ok,'GitHub proof request failed HTTP '+r.status+' '+suffix);return r.json()};
  const [run,jobs,history]=await Promise.all([api('/actions/runs/'+runId+'/attempts/'+attempt),api('/actions/runs/'+runId+'/attempts/'+attempt+'/jobs?per_page=100'),api('/commits?sha=main&per_page=1&path='+encodeURIComponent(p))]);
  const receipt=JSON.parse(fs.readFileSync(p,'utf8'));const out='public/data/daily-monitor/proof_'+date+'.json';
  const existing=fs.existsSync(out)?JSON.parse(fs.readFileSync(out,'utf8')):null;
  const result=buildProof({date,commit,blob,receipt,run,attempt,jobs:jobs.jobs,history,checkedAt:new Date().toISOString(),existing});
  fs.mkdirSync(path.dirname(out),{recursive:true});fs.writeFileSync(out,JSON.stringify(result,null,2)+'\n');
  console.log(JSON.stringify(result.records['X-11']));
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1});
module.exports={buildProof};
