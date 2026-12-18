'use strict';
// Stage exact research bytes for downstream validation. Never writes formal roots,
// never promotes flags, never grants authorization. The caller supplies a fresh
// directory outside the repository (normally RUNNER_TEMP).
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {createHash}=require('node:crypto');
const {parseDate}=require('./lib/twse_trading_day');
const sha=b=>createHash('sha256').update(b).digest('hex');
const read=f=>{if(!fs.lstatSync(f).isFile())throw Error('Not a regular file: '+f);return fs.readFileSync(f);};
const json=b=>JSON.parse(b.toString('utf8'));
const inside=(a,b)=>a===b||a.startsWith(b+path.sep);
function stage({root,evidenceDir,destination}){
 root=fs.realpathSync(root);evidenceDir=fs.realpathSync(evidenceDir);
 const parent=fs.realpathSync(path.dirname(path.resolve(destination)));
 const dest=path.join(parent,path.basename(destination));
 if(inside(dest,root)||inside(root,dest)||fs.existsSync(dest))throw Error('Candidate destination must be fresh and outside repository');
 const receiptBytes=read(path.join(evidenceDir,'pinned-replay-receipt.json'));
 const receipt=json(receiptBytes),date=receipt.forecast_date,base=receipt.base_trade_date;
 parseDate(date);parseDate(base);
 if(base>=date||receipt.receipt_status!=='isolated_replay_bound'||receipt.publication_status!=='DELAYED_RESEARCH'||receipt.prediction_allowed!==false||receipt.research_only!==true||!Array.isArray(receipt.publication_blockers))throw Error('Invalid research receipt');
 const readinessBytes=read(path.join(evidenceDir,'pinned-readiness.json'));
 const readiness=json(readinessBytes);
 if(sha(readinessBytes)!==receipt.evidence_sha256?.['pinned-readiness.json']||readiness.ready!==true||readiness.forecast_date!==date||readiness.base_trade_date!==base||readiness.pre_cutoff_anchor!==receipt.pre_cutoff_anchor)throw Error('Readiness receipt mismatch');
 const envFile=path.join(root,'data_market_environment',date,'market_environment.json');
 const envBytes=read(envFile),environment=json(envBytes);
 const {snapshot_hash,...envPayload}=environment;
 if(sha(envBytes)!==readiness.environment?.sha256||snapshot_hash!==readiness.environment?.snapshot_hash||sha(JSON.stringify(envPayload))!==snapshot_hash||environment.forecast_date_compact!==date||environment.base_trade_date_compact!==base)throw Error('Pinned environment mismatch');
 const strategyBytes=read(path.join(evidenceDir,'pinned-strategy-research.json'));
 const strategyEvidenceBytes=read(path.join(evidenceDir,'pinned-strategy-evidence.json'));
 const strategy=json(strategyBytes),strategyEvidence=json(strategyEvidenceBytes);
 if(strategyEvidence.forecast_date!==date||strategyEvidence.pre_cutoff_anchor!==receipt.pre_cutoff_anchor||
 strategyEvidence.strategy_sha256!==sha(strategyBytes)||strategyEvidence.prediction_allowed!==false||
 strategyEvidence.full_model_input_closure_verified!==false||strategy.research_only!==true||
 String(strategy.forecast_date).replaceAll('-','')!==date)throw Error('Strategy evidence mismatch');
 const outputs=new Map(),versions={};let universe=null;
 outputs.set('evidence/pinned-strategy-research.json',strategyBytes);
 outputs.set('evidence/pinned-strategy-evidence.json',strategyEvidenceBytes);
 for(const [v,src,target] of [['v1','data_predictions_delayed_research','data_predictions'],['v2','data_predictions_v2_delayed_research','data_predictions_v2']]){
  const folder=path.join(root,src,date),prefix=target+'/'+date+'/';
  if(!inside(fs.realpathSync(folder),root))throw Error('Source directory escaped repository');
  const manifestBytes=read(path.join(folder,'manifest.json')),manifest=json(manifestBytes);
  const entries=fs.readdirSync(folder).filter(n=>/^\d{4,6}\.json$/.test(n)).sort();
  const expected=receipt.versions?.[v];
  if(!expected||sha(manifestBytes)!==expected.manifest_sha256||!entries.length||entries.length!==expected.generated_reports||entries.length!==manifest.generated_reports||manifest.research_only!==true||manifest.pit_verified!==false||manifest.forecast_date_compact!==date)throw Error('Candidate manifest mismatch '+v);
  if(universe&&JSON.stringify(universe)!==JSON.stringify(entries))throw Error('Candidate universe mismatch');
  universe=entries;
  const hashes=entries.map(name=>{
   const bytes=read(path.join(folder,name)),row=json(bytes);
   if(row.research_only!==true||row.pit_verified!==false||row.eligible_for_preopen_performance!==false||String(row.stock_code)!==name.slice(0,-5)||String(row.forecast_date).replaceAll('-','')!==date||String(row.base_trade_date).replaceAll('-','')!==base)throw Error('Candidate row mismatch '+name);
   outputs.set(prefix+name,bytes);return [name,sha(bytes)];
  });
  if(sha(JSON.stringify(hashes))!==expected.reports_sha256)throw Error('Candidate reports hash mismatch '+v);
  outputs.set(prefix+'manifest.json',manifestBytes);
  outputs.set(prefix+'prediction-data-readiness.json',readinessBytes);
  for(const name of ['summary.json','market-snapshot.json','missing-data-stocks.json','reconstructed-risk.json']){
   const file=path.join(folder,name);if(fs.existsSync(file))outputs.set(prefix+name,read(file));
  }
  versions[v]={report_count:entries.length,original_reports_sha256:expected.reports_sha256};
 }
 outputs.set('candidate-preview.html',Buffer.from(require('./render_delayed_candidate_preview').renderCandidatePreview({date,base,anchor:receipt.pre_cutoff_anchor,versions,strategy:strategyEvidence})));
 outputs.set('data_market_environment/'+date+'/market_environment.json',envBytes);
 outputs.set('evidence/pinned-replay-receipt.json',receiptBytes);
 const fileHashes=Object.fromEntries([...outputs].sort(([a],[b])=>a.localeCompare(b)).map(([name,bytes])=>[name,sha(bytes)]));
 const result={schema_version:1,forecast_date:date,base_trade_date:base,pre_cutoff_anchor:receipt.pre_cutoff_anchor,publication_status:'DELAYED_RESEARCH',candidate_only:true,prediction_allowed:false,research_only:true,publication_blockers:receipt.publication_blockers,versions,files_sha256:fileHashes,candidate_sha256:sha(JSON.stringify(fileHashes))};
 // All validation precedes writes. Stage in same parent then rename.
 const tmp=fs.mkdtempSync(path.join(parent,'.delayed-candidate-'));
 try{for(const [name,bytes] of outputs){const file=path.join(tmp,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,bytes,{flag:'wx'});}fs.writeFileSync(path.join(tmp,'candidate-receipt.json'),JSON.stringify(result,null,2),{flag:'wx'});if(fs.existsSync(dest))throw Error('Candidate destination exists');fs.renameSync(tmp,dest);}catch(e){fs.rmSync(tmp,{recursive:true,force:true});throw e;}
 return result;
}
if(require.main===module){try{const result=stage({root:process.argv[2],evidenceDir:process.argv[3],destination:process.argv[4]});console.log(JSON.stringify({forecast_date:result.forecast_date,versions:result.versions,candidate_sha256:result.candidate_sha256,prediction_allowed:false,publication_blockers:result.publication_blockers},null,2));}catch(e){console.error(e.message);process.exitCode=1;}}
module.exports={stage};
