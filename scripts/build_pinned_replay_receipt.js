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
 const readEvidence={};
 for(const stage of ['v1','v2']){
  const report=json(path.join(evidenceDir,'pinned-'+stage+'-reads.json'));
  if(report.stage!==stage||report.exit_code!==0||!Array.isArray(report.violations)||report.violations.length!==0||!report.reads||!Object.keys(report.reads).length)throw Error('Invalid read evidence: '+stage);
  for(const [file,record] of Object.entries(report.reads)){
   if(!file||path.isAbsolute(file)||file.split('/').includes('..')||!/^[a-f0-9]{64}$/.test(record.sha256||'')||!['anchor_blob','approved_derived','replay_output'].includes(record.origin))throw Error('Invalid read record: '+file);
   if(record.origin==='anchor_blob'){
    const bytes=execFileSync('git',['show',anchor+':'+file],{cwd:root,maxBuffer:128*1024*1024});
    if(sha(bytes)!==record.sha256)throw Error('Anchor read hash mismatch: '+file);
   }else{
    if(sha(fs.readFileSync(path.join(root,file)))!==record.sha256)throw Error('Replay read hash mismatch: '+file);
   }
  }
  readEvidence[stage]={read_count:Object.keys(report.reads).length,missing_count:Array.isArray(report.missing)?report.missing.length:null,violation_count:0};
 }
 const modelAdapter=fs.readFileSync(path.join(evidenceDir,'pinned-replay-adapter.diff'),'utf8');
 const normalizationPolicy=fs.readFileSync(path.join(evidenceDir,'normalization-policy-commit.txt'),'utf8').trim();
 if(!/^[a-f0-9]{40}$/.test(normalizationPolicy))throw Error('Invalid normalization policy commit');
 const ancestry=require('node:child_process').spawnSync('git',['merge-base','--is-ancestor',normalizationPolicy,anchor],{cwd:root});
 if(ancestry.error||![0,1].includes(ancestry.status))throw Error('Unable to verify normalization policy ancestry');
 const normalizationPolicyIsPinned=ancestry.status===0;
 // Check actual on-disk model bytes, not just the supplied diff report.
 const modelFiles=['scripts/generate_all_stock_predictions.js','scripts/generate_all_stock_predictions_v2.js','scripts/resolve_forecast_dates.js','scripts/prediction_price_readiness.js','scripts/prediction_execution_policy.js','scripts/backfill_normalized_data.js'];
 const modelEvidence=Object.fromEntries(modelFiles.map(file=>{
  const pinned=execFileSync('git',['show',anchor+':'+file],{cwd:root,maxBuffer:32*1024*1024});
  const actual=fs.readFileSync(path.join(root,file));
  return [file,{anchor_sha256:sha(pinned),actual_sha256:sha(actual),matches_anchor:pinned.equals(actual)}];
 }));
 const normalizationFile='scripts/prepare_and_verify_forecast_inputs.js';
 const policyBytes=execFileSync('git',['show',normalizationPolicy+':'+normalizationFile],{cwd:root,maxBuffer:32*1024*1024});
 const claimedPolicyHash=fs.readFileSync(path.join(evidenceDir,'normalization-policy-sha256.txt'),'utf8').trim().split(/\s+/)[0];
 if(sha(policyBytes)!==claimedPolicyHash)throw Error('Normalization policy hash mismatch');
 const pinnedPolicy=execFileSync('git',['show',anchor+':'+normalizationFile],{cwd:root,maxBuffer:32*1024*1024});
 const normalizationMatchesAnchor=policyBytes.equals(pinnedPolicy);
 const modelMatchesAnchor=modelAdapter.trim()===''&&Object.values(modelEvidence).every(x=>x.matches_anchor);
 const publicationBlockers=['full_model_input_closure_not_verified',...(!normalizationPolicyIsPinned?['normalization_policy_not_in_anchor']:[]),...(!modelMatchesAnchor?['model_adapter_not_in_anchor']:[]),...(!normalizationMatchesAnchor?['normalization_bytes_differ_from_anchor']:[])];
 const evidence_files=['pinned-v1-reads.json','pinned-v2-reads.json','pinned-readiness.json','pit-inventory.json','pinned-anchor-observation.json','pinned-normalization.json','pinned-risk-sha256.txt','normalization-policy-commit.txt','normalization-policy-sha256.txt','pinned-replay-adapter.diff'];
 const evidence_sha256=Object.fromEntries(evidence_files.map(f=>[f,sha(fs.readFileSync(path.join(evidenceDir,f)))]));
 const candidate_input_evidence_sha256=sha(JSON.stringify({anchor,tree:audit.candidate_pre_cutoff_tree,evidence_sha256}));
 return {model_evidence:modelEvidence,normalization_matches_anchor:normalizationMatchesAnchor,read_evidence:readEvidence,normalization_policy_in_anchor:normalizationPolicyIsPinned,model_matches_anchor:modelMatchesAnchor,publication_blockers:publicationBlockers,candidate_input_evidence_sha256,schema_version:1,forecast_date:date,base_trade_date:base,decision_cutoff:audit.decision_cutoff,pre_cutoff_anchor:anchor,observation_run_id:observation.observation_run_id,replay_run_id:runId,versions,evidence_sha256,receipt_status:'isolated_replay_bound',full_model_input_closure_verified:false,prediction_allowed:false,publication_status:'DELAYED_RESEARCH',research_only:true,eligible_for_model_performance:false,eligible_for_preopen_performance:false};
}
if(require.main===module){try{console.log(JSON.stringify(buildReceipt({root:process.argv[2],evidenceDir:process.argv[3],runId:process.env.GITHUB_RUN_ID}),null,2));}catch(e){console.error(e.message);process.exitCode=1;}}
module.exports={buildReceipt};
