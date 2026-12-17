'use strict';
// Binds an isolated replay to its evidence. This is not publication authorization.
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const sha=b=>createHash('sha256').update(b).digest('hex');
const json=f=>JSON.parse(fs.readFileSync(f,'utf8'));
function buildReceipt({root,evidenceDir,runId}){
 const audit=json(path.join(evidenceDir,'pit-inventory.json'));
 const observation=json(path.join(evidenceDir,'pinned-anchor-observation.json'));
 const normalization=json(path.join(evidenceDir,'pinned-normalization.json'));
 const date=audit.forecast_date,base=audit.base_trade_date,anchor=audit.pre_cutoff_anchor;
 const cutoff=Date.parse(audit.decision_cutoff);
 if(!/^20\d{6}$/.test(date)||!/^20\d{6}$/.test(base)||base>=date||!/^[a-f0-9]{40}$/.test(anchor)||!Number.isFinite(cutoff)||!/^[0-9]+$/.test(runId||''))throw Error('Invalid replay identity');
 if(observation.forecast_date!==date||observation.pre_cutoff_anchor!==anchor||observation.anchor_observed_before_cutoff!==true||!(Date.parse(observation.observed_at)<cutoff)||normalization.base_date!==base||normalization.source_commit!==anchor||normalization.source_files_mutated!==false)throw Error('Evidence identity mismatch');
 const git=args=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
 if(git(['rev-parse','HEAD'])!==anchor)throw Error('Replay HEAD mismatch');
 const versions={};
 let codes=null;
 for(const [version,dir] of [['v1','data_predictions_delayed_research'],['v2','data_predictions_v2_delayed_research']]){
  const folder=path.join(root,dir,date);
  const m=json(path.join(folder,'manifest.json'));
  const files=fs.readdirSync(folder).filter(f=>/^\d{4,6}\.json$/.test(f)).sort();
  if(!files.length||m.generated_reports!==files.length||m.forecast_date_compact!==date||String(m.base_trade_date).replaceAll('-','')!==base||!(Date.parse(m.generated_at)>=cutoff))throw Error('Replay manifest mismatch '+version);
  const sameFlags=p=>p.research_only===true&&p.pit_verified===false&&p.eligible_for_preopen_performance===false;
  if(!sameFlags(m))throw Error('Unexpected publication flags');
  if(codes&&JSON.stringify(codes)!==JSON.stringify(files))throw Error('V1/V2 universe mismatch');
  codes=files;
  const hashes=files.map(f=>{const bytes=fs.readFileSync(path.join(folder,f));const p=JSON.parse(bytes);if(!sameFlags(p)||String(p.stock_code)!==f.slice(0,-5)||String(p.forecast_date).replaceAll('-','')!==date||String(p.base_trade_date).replaceAll('-','')!==base)throw Error('Invalid replay row '+f);return [f,sha(bytes)];});
  versions[version]={generated_at:m.generated_at,generated_reports:files.length,manifest_sha256:sha(fs.readFileSync(path.join(folder,'manifest.json'))),reports_sha256:sha(JSON.stringify(hashes))};
 }
 const readiness=json(path.join(evidenceDir,'pinned-readiness.json'));
 if(readiness.ready!==true||readiness.forecast_date!==date||readiness.base_trade_date!==base||readiness.pre_cutoff_anchor!==anchor||readiness.observation_run_id!==observation.observation_run_id||readiness.stale_fallback_allowed!==false)throw Error('Pinned readiness mismatch');
 const required=['price_sma','institutional','margin','broker','twse_index','market_news'];
 if(!required.every(k=>{const v=readiness.sources?.[k];return v?.status==='fresh'&&v.actual_date===base&&/^[a-f0-9]{64}$/.test(v.sha256||'');}))throw Error('Incomplete pinned readiness');
 const evidence_files=['pinned-readiness.json','pit-inventory.json','pinned-anchor-observation.json','pinned-normalization.json','pinned-risk-sha256.txt','normalization-policy-commit.txt','normalization-policy-sha256.txt','pinned-replay-adapter.diff'];
 const evidence_sha256=Object.fromEntries(evidence_files.map(f=>[f,sha(fs.readFileSync(path.join(evidenceDir,f)))]));
 const candidate_input_evidence_sha256=sha(JSON.stringify({anchor,tree:audit.candidate_pre_cutoff_tree,evidence_sha256}));
 return {candidate_input_evidence_sha256,schema_version:1,forecast_date:date,base_trade_date:base,decision_cutoff:audit.decision_cutoff,pre_cutoff_anchor:anchor,observation_run_id:observation.observation_run_id,replay_run_id:runId,versions,evidence_sha256,receipt_status:'isolated_replay_bound',full_model_input_closure_verified:false,prediction_allowed:false,publication_status:'DELAYED_RESEARCH',research_only:true,eligible_for_model_performance:false,eligible_for_preopen_performance:false};
}
if(require.main===module){try{console.log(JSON.stringify(buildReceipt({root:process.argv[2],evidenceDir:process.argv[3],runId:process.env.GITHUB_RUN_ID}),null,2));}catch(e){console.error(e.message);process.exitCode=1;}}
module.exports={buildReceipt};
