'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {fingerprintV1,fingerprintCommittedV1,verifyV2Source}=require('../scripts/prediction_v1_source_fingerprint');
const date='20261209';
function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'committed-v1-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const git=(cmd,args,opts={})=>execFileSync(cmd,args,{...opts,cwd:root,stdio:opts.stdio||['ignore','pipe','pipe']});
 const run=(...args)=>git('git',args,{encoding:'utf8'}).trim();
 run('init','-q');run('config','user.name','Fixture');run('config','user.email','fixture@example.invalid');
 const dir=path.join(root,'data_predictions',date);fs.mkdirSync(dir,{recursive:true});
 const write=(name,value)=>fs.writeFileSync(path.join(dir,name),typeof value==='string'?value:JSON.stringify(value));
 write('manifest.json',{forecast_date_compact:date,generated_reports:2});
 write('generation-status.txt','success\n');write('prediction-data-readiness.json',{ready:true,forecast_date:date});
 for(const code of ['1101','2330'])write(code+'.json',{stock_code:code,forecast_date:'2026-12-09',direction_score:3});
 const commit=()=>{run('add','.');run('commit','-qm','fixture');return run('rev-parse','HEAD');};
 const initial=commit();
 return {root,dir,git,run,write,commit,initial,current:()=>fingerprintV1({date,root}),original:()=>fingerprintCommittedV1({date,commit:initial,git})};
}
test('committed bytes yield identical source fingerprint',t=>{const f=fixture(t);assert.deepEqual(f.original(),f.current());});
test('working tree enrichment cannot change historical fingerprint',t=>{const f=fixture(t),a=f.original();f.write('2330.json',{stock_code:'2330',forecast_date:'2026-12-09',direction_score:3,fundamental_signal:{score:5}});assert.notDeepEqual(f.current(),a);assert.deepEqual(f.original(),a);assert.match(f.run('status','--porcelain'),/2330.json/);});
test('later committed enrichment does not change historical fingerprint',t=>{const f=fixture(t),a=f.original();f.write('2330.json',{stock_code:'2330',forecast_date:'2026-12-09',direction_score:3,fundamental_signal:{score:5}});const later=f.commit();assert.deepEqual(f.original(),a);assert.deepEqual(fingerprintCommittedV1({date,commit:later,git:f.git}),f.current());assert.notDeepEqual(f.current(),a);});
test('unrelated commit does not change source fingerprint',t=>{const f=fixture(t),a=f.original();fs.writeFileSync(path.join(f.root,'unrelated.txt'),'new');const later=f.commit();assert.deepEqual(fingerprintCommittedV1({date,commit:later,git:f.git}),a);});
test('missing report in committed source fails',t=>{const f=fixture(t);fs.unlinkSync(path.join(f.dir,'2330.json'));const later=f.commit();assert.throws(()=>fingerprintCommittedV1({date,commit:later,git:f.git}),/report count mismatch/);});
test('incorrect stock identity in committed source fails',t=>{const f=fixture(t);f.write('2330.json',{stock_code:'2303',forecast_date:'2026-12-09'});const later=f.commit();assert.throws(()=>fingerprintCommittedV1({date,commit:later,git:f.git}),/report identity mismatch/);});
test('unsuccessful committed generation fails',t=>{const f=fixture(t);f.write('generation-status.txt','failed');const later=f.commit();assert.throws(()=>fingerprintCommittedV1({date,commit:later,git:f.git}),/generation not successful/);});
test('invalid commit identity rejected before git',()=>{assert.throws(()=>fingerprintCommittedV1({date,commit:'HEAD',git:()=>{throw Error('unexpected git invocation');}}),/Invalid V1 source commit/);});
test('unknown commit fails without modifying working tree',t=>{const f=fixture(t);assert.throws(()=>fingerprintCommittedV1({date,commit:'f'.repeat(40),git:f.git}));assert.equal(f.run('status','--porcelain'),'');assert.equal(f.run('rev-parse','HEAD'),f.initial);});

function lineage(t){
 const f=fixture(t);
 f.run('update-ref','refs/remotes/origin/main',f.initial);
 const manifest={v1_source_commit:f.initial,v1_source_fingerprint:f.original(),generated_reports:2};
 return {...f,manifest,verify:(m=manifest)=>verifyV2Source({date,manifest:m,git:f.git})};
}
test('verified V2 lineage resolves source on origin/main',t=>{const f=lineage(t);assert.deepEqual(f.verify(),{commit:f.initial,fingerprint:f.original()});});
test('V2 lineage remains verifiable after later enrichment',t=>{const f=lineage(t);f.write('2330.json',{stock_code:'2330',forecast_date:'2026-12-09',direction_score:3,fundamental_signal:{score:5}});const later=f.commit();f.run('update-ref','refs/remotes/origin/main',later);assert.deepEqual(f.verify().fingerprint,f.original());assert.notDeepEqual(f.verify().fingerprint,f.current());});
test('V2 missing source commit fails closed',t=>{const f=lineage(t);assert.throws(()=>f.verify({...f.manifest,v1_source_commit:undefined}),/Missing or invalid V2 source commit/);});
test('V2 altered source digest rejected',t=>{const f=lineage(t);assert.throws(()=>f.verify({...f.manifest,v1_source_fingerprint:{...f.original(),sha256:'0'.repeat(64)}}),/committed source fingerprint mismatch/);});
test('V2 altered source report count rejected',t=>{const f=lineage(t);assert.throws(()=>f.verify({...f.manifest,generated_reports:3}),/source report count mismatch/);});
test('V2 source commit not reachable on origin/main rejected',t=>{const f=lineage(t);f.write('2330.json',{stock_code:'2330',forecast_date:'2026-12-09',direction_score:6});const later=f.commit();assert.throws(()=>f.verify({...f.manifest,v1_source_commit:later,v1_source_fingerprint:f.current()}));});
test('V2 missing source fingerprint rejected',t=>{const f=lineage(t);assert.throws(()=>f.verify({...f.manifest,v1_source_fingerprint:undefined}),/committed source fingerprint mismatch/);});
