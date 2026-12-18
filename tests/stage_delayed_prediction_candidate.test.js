'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {stage}=require('../scripts/stage_delayed_prediction_candidate');
const sha=b=>createHash('sha256').update(b).digest('hex');
const date='20261217',base='20261216',anchor='a'.repeat(40);
function fixture(t){
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'candidate-test-'));
 t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
 const root=path.join(temp,'repo'),evidenceDir=path.join(temp,'evidence'),destination=path.join(temp,'candidate');
 fs.mkdirSync(root);fs.mkdirSync(evidenceDir);
 const write=(file,p)=>{fs.mkdirSync(path.dirname(file),{recursive:true});const bytes=Buffer.from(JSON.stringify(p));fs.writeFileSync(file,bytes);return bytes;};
 const env={forecast_date_compact:date,base_trade_date_compact:base};
 const snapshot_hash=sha(JSON.stringify(env));
 const envBytes=write(path.join(root,'data_market_environment',date,'market_environment.json'),{...env,snapshot_hash});
 const readiness=write(path.join(evidenceDir,'pinned-readiness.json'),{ready:true,forecast_date:date,base_trade_date:base,pre_cutoff_anchor:anchor,environment:{sha256:sha(envBytes),snapshot_hash}});
 const versions={};
 for(const [v,dir] of [['v1','data_predictions_delayed_research'],['v2','data_predictions_v2_delayed_research']]){
 const folder=path.join(root,dir,date);
 const m=write(path.join(folder,'manifest.json'),{forecast_date_compact:date,generated_reports:1,research_only:true,pit_verified:false});
 const row=write(path.join(folder,'2330.json'),{stock_code:'2330',forecast_date:'2026-12-17',base_trade_date:'2026-12-16',research_only:true,pit_verified:false,eligible_for_preopen_performance:false,direction_score:3});
 versions[v]={generated_reports:1,manifest_sha256:sha(m),reports_sha256:sha(JSON.stringify([['2330.json',sha(row)]]))};
 }
 write(path.join(evidenceDir,'pinned-replay-receipt.json'),{forecast_date:date,base_trade_date:base,pre_cutoff_anchor:anchor,receipt_status:'isolated_replay_bound',publication_status:'DELAYED_RESEARCH',prediction_allowed:false,research_only:true,publication_blockers:['full_model_input_closure_not_verified'],versions,evidence_sha256:{'pinned-readiness.json':sha(readiness)}});
 const strategy=write(path.join(evidenceDir,'pinned-strategy-research.json'),{forecast_date:date,research_only:true});
 write(path.join(evidenceDir,'pinned-strategy-evidence.json'),{forecast_date:date,pre_cutoff_anchor:anchor,strategy_sha256:sha(strategy),prediction_allowed:false,full_model_input_closure_verified:false});
 return {root,evidenceDir,destination};
}
test('stages both exact model outputs without granting authorization',t=>{const f=fixture(t);const result=stage(f);assert.equal(result.prediction_allowed,false);assert.equal(result.research_only,true);assert.equal(result.versions.v1.report_count,1);assert.equal(result.versions.v2.report_count,1);for(const [src,dst] of [['data_predictions_delayed_research','data_predictions'],['data_predictions_v2_delayed_research','data_predictions_v2']]){const target=path.join(f.destination,dst,date,'2330.json');assert.deepEqual(fs.readFileSync(target),fs.readFileSync(path.join(f.root,src,date,'2330.json')));assert.equal(JSON.parse(fs.readFileSync(target)).research_only,true);assert.equal(fs.existsSync(path.join(f.root,dst)),false);}});
test('rejects changed report bytes before staging',t=>{const f=fixture(t);const file=path.join(f.root,'data_predictions_delayed_research',date,'2330.json');const p=JSON.parse(fs.readFileSync(file));p.direction_score=4;fs.writeFileSync(file,JSON.stringify(p));assert.throws(()=>stage(f),/reports hash mismatch/);assert.equal(fs.existsSync(f.destination),false);});
test('rejects tampered readiness',t=>{const f=fixture(t);fs.appendFileSync(path.join(f.evidenceDir,'pinned-readiness.json'),' ');assert.throws(()=>stage(f),/Readiness receipt mismatch/);});
test('rejects existing destination without overwriting',t=>{const f=fixture(t);fs.mkdirSync(f.destination);const marker=path.join(f.destination,'existing');fs.writeFileSync(marker,'preserved');assert.throws(()=>stage(f),/destination/);assert.equal(fs.readFileSync(marker,'utf8'),'preserved');});
test('rejects destination inside repository',t=>{const f=fixture(t);f.destination=path.join(f.root,'data_predictions');assert.throws(()=>stage(f),/outside repository/);assert.equal(fs.existsSync(f.destination),false);});

test('rejects modified strategy evidence',t=>{const f=fixture(t);fs.appendFileSync(path.join(f.evidenceDir,'pinned-strategy-research.json'),' ');assert.throws(()=>stage(f),/Strategy evidence mismatch/);});

test('preview is isolated and clearly marked research',t=>{
 const f=fixture(t);stage(f);
 const html=fs.readFileSync(path.join(f.destination,'candidate-preview.html'),'utf8');
 assert.match(html,/尚未授權發布/);assert.match(html,/不得納入正式績效/);
});
