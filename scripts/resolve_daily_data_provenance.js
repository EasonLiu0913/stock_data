#!/usr/bin/env node
'use strict';
// A green Run or matching wall-clock time is never proof. Match the exact data
// file's last modifying commit to the destination SHA of a successful job push.
const fs=require('node:fs'),path=require('node:path');
const SHA=/^[a-f0-9]{40}$/;
const safePath=p=>typeof p==='string'&&!p.startsWith('/')&&!p.split('/').includes('..')&&!p.includes('\\');
function pushedCommit(log,sha){
 if(!SHA.test(sha))return false;
 for(const line of String(log).split(/\r?\n/)){
  const clean=line.replace(/\x1b\[[0-9;]*m/g,'');
  const m=clean.match(/^(?:\d{4}-\d{2}-\d{2}T[\d:.]+Z\s+)?\s*[a-f0-9]{7,40}\.\.([a-f0-9]{7,40})\s+(?:HEAD|main|refs\/heads\/main)\s+->\s+(?:main|refs\/heads\/main)\s*$/);
  if(m&&sha.startsWith(m[1]))return true;
 }
 return false;
}
function matchEvidence(row,record){
 return Boolean(row?.data_file&&record&&row.id===record.id&&row.data_file.path===record.path&&SHA.test(record.blob_sha||'')&&row.data_file.blob_sha===record.blob_sha&&SHA.test(record.commit||'')&&/^\d+$/.test(String(record.run_id))&&/^\d+$/.test(String(record.job_id))&&record.job_conclusion==='success'&&record.proof==='exact_main_push');
}
function eligibleJob(j){return j.conclusion==='success'&&(j.steps||[]).some(s=>s.conclusion==='success'&&/commit|push|publish|persist|sync|save|checkpoint/i.test(s.name));}
const alternate={'P2-01':['daily-stock-prediction.yml'],'P2-07':['crawl-twse-margin-balance.yml'],'P2-05':['crawl-twse-margin-balance.yml']};
async function collect({report,old={},api,logs,now=Date.now(),deadline=now+240000}){
 if(!SHA.test(report.source_commit||'')||!/^20\d{6}$/.test(report.date))throw Error('Invalid report identity');
 const records={},cache=new Map();
 const cached=(key,fn)=>{if(!cache.has(key))cache.set(key,Promise.resolve().then(fn));return cache.get(key);};
 const work=report.rows.filter(r=>r.data_file&&SHA.test(r.data_file.blob_sha||'')&&safePath(r.data_file.path)&&!['X-04','X-05','X-06','X-09'].includes(r.id));
 async function one(row){
  if(matchEvidence(row,old[row.id])){records[row.id]=old[row.id];return;}
  if(Date.now()>deadline)return;
  try{
   const file=row.data_file.path,commits=await cached('commit:'+file,()=>api('commits?sha='+report.source_commit+'&path='+encodeURIComponent(file)+'&per_page=1'));
   const c=commits?.[0],sha=c?.sha,at=Date.parse(c?.commit?.committer?.date);
   if(!SHA.test(sha||'')||!Number.isFinite(at))return;
   const from=new Date(at-12*3600000).toISOString(),to=new Date(at+120000).toISOString();
   for(const wf of [...new Set([row.workflow,...alternate[row.id]||[]])]){
    if(!/^[a-z0-9_.-]+\.yml$/i.test(wf))continue;
    const list=await cached('runs:'+wf+':'+from+':'+to,()=>api('actions/workflows/'+encodeURIComponent(wf)+'/runs?branch=main&per_page=100&created='+encodeURIComponent(from+'..'+to)));
    const candidates=(list?.workflow_runs||[]).filter(r=>r.status==='completed'&&Date.parse(r.created_at)<=at&&Date.parse(r.updated_at)>=at).sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at)).slice(0,8);
    for(const run of candidates){
     if(Date.now()>deadline)return;
     const js=await cached('jobs:'+run.id,()=>api('actions/runs/'+run.id+'/jobs?per_page=100'));
     for(const j of (js?.jobs||[]).filter(eligibleJob)){
      if(Date.parse(j.started_at)>at||Date.parse(j.completed_at)<at)continue;
      const log=await cached('log:'+j.id,()=>logs(j.id));
      if(!pushedCommit(log,sha))continue;
      records[row.id]={id:row.id,path:file,blob_sha:row.data_file.blob_sha,commit:sha,committed_at:c.commit.committer.date,run_id:run.id,job_id:j.id,job_conclusion:'success',run_conclusion:run.conclusion,proof:'exact_main_push'};
      return;
     }
    }
   }
  }catch(e){console.warn('Provenance unavailable for '+row.id+': '+String(e.message||e).slice(0,100));}
 }
 for(let i=0;i<work.length;i+=4)await Promise.all(work.slice(i,i+4).map(one));
 return Object.fromEntries(Object.entries(records).sort(([a],[b])=>a.localeCompare(b)));
}
async function main(){
 const reportPath=process.argv[2];if(!reportPath)throw Error('Usage: resolve_daily_data_provenance.js <report.json>');
 const report=JSON.parse(fs.readFileSync(reportPath,'utf8')),repo=process.env.GITHUB_REPOSITORY,token=process.env.GITHUB_TOKEN;
 if(repo!=='EasonLiu0913/stock_data'||!token)throw Error('Repository provenance API unavailable');
 const base='https://api.github.com/repos/'+repo+'/',headers={Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'stock-data-monitor'};
 const api=async p=>{const r=await fetch(base+p,{headers,signal:AbortSignal.timeout(20000)});if(!r.ok)throw Error('API '+r.status);return r.json();};
 const logs=async id=>{const r=await fetch(base+'actions/jobs/'+id+'/logs',{headers,redirect:'follow',signal:AbortSignal.timeout(30000)});if(!r.ok)throw Error('Logs '+r.status);const reader=r.body.getReader(),chunks=[];let bytes=0;while(true){const v=await reader.read();if(v.done)break;bytes+=v.value.byteLength;if(bytes>32*1024*1024){await reader.cancel();throw Error('Job log exceeds bounded evidence budget');}chunks.push(Buffer.from(v.value));}return Buffer.concat(chunks).toString('utf8');};
 const output=path.join(path.dirname(reportPath),'proof_'+report.date+'.json');let oldDoc={};try{oldDoc=JSON.parse(fs.readFileSync(output,'utf8'));}catch{}
 const records=await collect({report,old:oldDoc.date===report.date?oldDoc.records:{},api,logs});
 // If no evidence is gained or changed, keep the existing archive and timestamp.
 const sortedOld=Object.fromEntries(Object.entries(oldDoc.records||{}).sort(([a],[b])=>a.localeCompare(b)));
 if(JSON.stringify(sortedOld)===JSON.stringify(records)){console.log('Unchanged exact-date Action evidence: '+Object.keys(records).length);return;}
 fs.writeFileSync(output,JSON.stringify({schema_version:1,date:report.date,checked_at:new Date().toISOString(),records},null,2)+'\n');
 console.log('Matched exact-date Action evidence: '+Object.keys(records).length);
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={pushedCommit,matchEvidence,collect,eligibleJob};
