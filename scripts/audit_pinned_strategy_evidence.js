'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const sha=b=>createHash('sha256').update(b).digest('hex');
// Evidence for review only. This synchronous observer cannot certify full PIT closure.
function auditStrategy({root,evidenceDir}){
 const read=name=>fs.readFileSync(path.join(evidenceDir,name));
 const inventory=JSON.parse(read('pit-inventory.json'));
 const report=JSON.parse(read('pinned-strategy-reads.json'));
 const bytes=read('pinned-strategy-research.json');
 const snapshot=JSON.parse(bytes);
 const anchor=inventory.pre_cutoff_anchor;
 if(!/^[a-f0-9]{40}$/.test(anchor||'')||snapshot.pre_cutoff_anchor!==anchor||
 String(snapshot.forecast_date).replaceAll('-','')!==inventory.forecast_date||snapshot.research_only!==true||
 snapshot.prediction_allowed!==false||snapshot.eligible_for_model_performance!==false||
 snapshot.eligible_for_preopen_performance!==false)throw Error('Invalid strategy identity or flags');
 if(execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim()!==anchor)throw Error('Anchor mismatch');
 if(report.stage!=='strategy'||report.exit_code!==0||!Array.isArray(report.violations)||report.violations.length||!report.reads||!Object.keys(report.reads).length)throw Error('Invalid strategy read evidence');
 for(const [file,record] of Object.entries(report.reads)){
  if(!file||path.isAbsolute(file)||file.split('/').includes('..')||!/^[a-f0-9]{64}$/.test(record.sha256||''))throw Error('Invalid read path');
  let data;
  if(record.origin==='anchor_blob') data=execFileSync('git',['show',anchor+':'+file],{cwd:root,maxBuffer:128*1024*1024});
  else if(['approved_derived','replay_output'].includes(record.origin)){
   const absolute=path.resolve(root,file);
   if(!absolute.startsWith(path.resolve(root)+path.sep)||fs.realpathSync(absolute)!==absolute)throw Error('Invalid derived path');
   data=fs.readFileSync(absolute);
  }else throw Error('Unknown read origin');
  if(sha(data)!==record.sha256)throw Error('Strategy read hash mismatch: '+file);
 }
 return {forecast_date:inventory.forecast_date,pre_cutoff_anchor:anchor,strategy_sha256:sha(bytes),
 reads_sha256:sha(read('pinned-strategy-reads.json')),read_count:Object.keys(report.reads).length,
 full_model_input_closure_verified:false,prediction_allowed:false,publication_status:'DELAYED_RESEARCH'};
}
if(require.main===module){try{console.log(JSON.stringify(auditStrategy({root:process.argv[2],evidenceDir:process.argv[3]}),null,2));}catch(e){console.error(e.message);process.exitCode=1;}}
module.exports={auditStrategy};
