'use strict';
// Read-only evidence inventory, not generation authorization.
const {execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const {plan}=require('./plan_historical_prediction_pit');
const {compareSma}=require('./audit_sma_backfill_content');
const ROOT=require('node:path').resolve(__dirname,'..');
const INPUT_PATHS=['data_fubon','data_twse_institutional_investors','data_normalized/institutional_investors','data_normalized/broker_details','data_twse_margin_balance','data_fubon_broker_details','data_twse_mi_index','data_twse_market_chart','data_market_risk','data_market_news','data_external_market','data_history_sma','data_twse','data_prediction_context','config','data_taifex_major_institutional_traders_futures_contracts','data_market_environment','scripts','package.json','package-lock.json'];
function git(args,root){return execFileSync('git',args,{cwd:root,encoding:'utf8',maxBuffer:32*1024*1024}).trim();}
// Record the entire committed tree, not only the candidate input directories.
// This binds code, configuration, calendars and any unenumerated dependencies.
// It is a candidate fingerprint, NOT evidence of source publication times.
function fingerprintCandidateTree(ref,root){
 const tree=git(['rev-parse',ref+'^{tree}'],root);
 if(!/^[a-f0-9]{40}$/.test(tree))throw Error('Invalid candidate tree SHA');
 return {tree_sha:tree,sha256:createHash('sha256').update('git-tree-v1:'+tree).digest('hex')};
}
function audit(date,root=ROOT,now=new Date()){
 const p=plan(date,root,now);
 const paths=p.pre_cutoff_anchor?INPUT_PATHS.map(file=>{
  const changes=git(['diff','--name-only',p.pre_cutoff_anchor,p.head_sha,'--',file],root).split('\n').filter(Boolean);
  return {path:file,changed_count:changes.length,changed_examples:changes.slice(0,10)};
 }):[];
 const sma=[];
 if(p.pre_cutoff_anchor){
  const files=git(['diff','--name-only',p.pre_cutoff_anchor,p.head_sha,'--','data_fubon'],root).split('\n').filter(file=>/^data_fubon\/fubon_20\d{6}_sma\.json$/.test(file)&&file.match(/20\d{6}/)[0]<=p.base_trade_date);
  const read=(ref,file)=>{
   try{return JSON.parse(git(['show',ref+':'+file],root));}
   catch(e){
    // Missing files are distinct from unreadable or malformed existing files.
    try{git(['cat-file','-e',ref+':'+file],root);}catch{return {};}
    throw e;
   }
  };
  for(const file of files)sma.push({file,...compareSma(read(p.pre_cutoff_anchor,file),read(p.head_sha,file),p.base_trade_date)});
 }
 return {...p,sma_content_audit:sma,execution_mode:'delayed_or_historical_audit',input_tree_changes:paths,candidate_pre_cutoff_tree:p.pre_cutoff_anchor?fingerprintCandidateTree(p.pre_cutoff_anchor,root):null,candidate_current_tree:fingerprintCandidateTree(p.head_sha,root),full_model_input_closure_verified:false,prediction_allowed:false};
}
if(require.main===module){try{console.log(JSON.stringify(audit(process.argv[2]),null,2));}catch(e){console.error(e.message);process.exitCode=1;}}
module.exports={audit,INPUT_PATHS,fingerprintCandidateTree};
