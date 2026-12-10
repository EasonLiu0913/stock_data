'use strict';
// Hash exact V1 input bytes in deterministic order, independent of the mutable environment.
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {parseDate}=require('./lib/twse_trading_day');
function fingerprintV1({date,root=path.resolve(__dirname,'..')}){
 parseDate(date);
 const dir=path.join(root,'data_predictions',date);
 const manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json'),'utf8'));
 if(String(manifest.forecast_date_compact||manifest.forecast_date||'').replaceAll('-','')!==date)throw Error('V1 manifest date mismatch');
 const files=fs.readdirSync(dir,{withFileTypes:true}).filter(e=>/^\d{4,6}\.json$/.test(e.name)).sort((a,b)=>a.name.localeCompare(b.name));
 if(!Number.isSafeInteger(manifest.generated_reports)||manifest.generated_reports<1||files.length!==manifest.generated_reports)throw Error('V1 report count mismatch');
 const hash=createHash('sha256');
 const add=(name,bytes)=>{hash.update(JSON.stringify([name,bytes.length]));hash.update(bytes);};
 for(const name of ['manifest.json','generation-status.txt','prediction-data-readiness.json']){
  const file=path.join(dir,name);
  if(!fs.lstatSync(file).isFile())throw Error('Invalid V1 evidence file '+name);
  const bytes=fs.readFileSync(file);
  if(name==='generation-status.txt'&&bytes.toString('utf8').trim()!=='success')throw Error('V1 generation not successful');
  add(name,bytes);
 }
 for(const entry of files){
  if(!entry.isFile())throw Error('Invalid V1 report file '+entry.name);
  const bytes=fs.readFileSync(path.join(dir,entry.name));
  const report=JSON.parse(bytes.toString('utf8'));
  if(String(report.stock_code)!==entry.name.slice(0,-5)||String(report.forecast_date||'').replaceAll('-','')!==date)throw Error('V1 report identity mismatch '+entry.name);
  add(entry.name,bytes);
 }
 return {schema_version:1,forecast_date:date,report_count:files.length,sha256:hash.digest('hex')};
}
// Independently recover the exact source digest from an immutable Git revision.
// No checkout, worktree mutation, or dependency on current dashboard enrichment.
function fingerprintCommittedV1({date,commit,git=require('node:child_process').execFileSync}){
 parseDate(date);
 if(!/^[a-f0-9]{40}$/.test(commit||''))throw Error('Invalid V1 source commit');
 const prefix='data_predictions/'+date+'/';
 const read=name=>git('git',['show',commit+':'+prefix+name],{maxBuffer:16*1024*1024});
 const names=git('git',['ls-tree','-r','--name-only',commit,'--',prefix],{encoding:'utf8',maxBuffer:16*1024*1024}).trim().split('\n').filter(Boolean).map(p=>p.slice(prefix.length)).filter(n=>/^\d{4,6}\.json$/.test(n)).sort((a,b)=>a.localeCompare(b));
 const manifest=JSON.parse(read('manifest.json').toString('utf8'));
 if(String(manifest.forecast_date_compact||manifest.forecast_date||'').replaceAll('-','')!==date)throw Error('V1 manifest date mismatch');
 if(!Number.isSafeInteger(manifest.generated_reports)||manifest.generated_reports<1||names.length!==manifest.generated_reports)throw Error('V1 report count mismatch');
 const hash=createHash('sha256');
 const add=(name,bytes)=>{hash.update(JSON.stringify([name,bytes.length]));hash.update(bytes);};
 for(const name of ['manifest.json','generation-status.txt','prediction-data-readiness.json']){
  const bytes=read(name);
  if(name==='generation-status.txt'&&bytes.toString('utf8').trim()!=='success')throw Error('V1 generation not successful');
  add(name,bytes);
 }
 for(const name of names){
  const bytes=read(name),report=JSON.parse(bytes.toString('utf8'));
  if(String(report.stock_code)!==name.slice(0,-5)||String(report.forecast_date||'').replaceAll('-','')!==date)throw Error('V1 report identity mismatch '+name);
  add(name,bytes);
 }
 return {schema_version:1,forecast_date:date,report_count:names.length,sha256:hash.digest('hex')};
}
// Validate lineage independently of the current worktree; callers still check current data.
function verifyV2Source({date,manifest,git=require('node:child_process').execFileSync}){
 parseDate(date);
 const commit=manifest?.v1_source_commit;
 if(!/^[a-f0-9]{40}$/.test(commit||''))throw Error('Missing or invalid V2 source commit');
 git('git',['merge-base','--is-ancestor',commit,'origin/main'],{stdio:'ignore'});
 const fingerprint=fingerprintCommittedV1({date,commit,git});
 require('node:assert/strict').deepEqual(manifest.v1_source_fingerprint,fingerprint,'V2 committed source fingerprint mismatch');
 if(manifest.generated_reports!==fingerprint.report_count)throw Error('V2 source report count mismatch');
 return {commit,fingerprint};
}
if(require.main===module){try{console.log(JSON.stringify(fingerprintV1({date:process.argv[2]})));}catch(e){console.error(e.message);process.exitCode=1;}}
module.exports={fingerprintV1,fingerprintCommittedV1,verifyV2Source};
