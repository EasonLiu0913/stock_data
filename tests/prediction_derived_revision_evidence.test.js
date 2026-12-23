'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {buildDerivedEvidence,assertDerivedReport,withoutVerifiedReplay}=require('../scripts/prediction_derived_revision_evidence');
const date='20261209';
function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'derived-prediction-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const git=(cmd,args,opts={})=>execFileSync(cmd,args,{...opts,cwd:root,stdio:opts.stdio||['ignore','pipe','pipe']});
 const run=(...args)=>git('git',args,{encoding:'utf8'}).trim();
 run('init','-q');run('config','user.name','Fixture');run('config','user.email','fixture@example.invalid');
 const dir=path.join(root,'data_predictions',date);fs.mkdirSync(dir,{recursive:true});
 const report={stock_code:'2330',forecast_date:'2026-12-09',direction_score:3,features:{rsi14:55}};
 const write=(name,value)=>fs.writeFileSync(path.join(dir,name),typeof value==='string'?value:JSON.stringify(value));
 write('manifest.json',{forecast_date_compact:date,forecast_date:'2026-12-09',base_trade_date:'2026-12-08',generated_reports:1});write('generation-status.txt','success\n');write('prediction-data-readiness.json',{ready:true});write('2330.json',report);write('summary.json',{stocks:[report]});
 const commit=()=>{run('add','.');run('commit','-qm','fixture');const sha=run('rev-parse','HEAD');run('update-ref','refs/remotes/origin/main',sha);return sha;};
 const sourceCommit=commit(),receipt={forecast_date:date,version:'v1',source_commit:sourceCommit,generated_reports:1,prediction_allowed:null,publication_verified:false};
 const receiptPath=path.join(root,'runtime/prediction-revisions',date,'v1',sourceCommit+'.json');fs.mkdirSync(path.dirname(receiptPath),{recursive:true});fs.writeFileSync(receiptPath,JSON.stringify({...receipt,recorded_by_run:'123:1'}));const receiptCommit=commit();
 const build=(derivedCommit=run('rev-parse','HEAD'))=>buildDerivedEvidence({date,sourceCommit,derivedCommit,git,read:()=>receipt});
 return {root,dir,report,write,commit,build,receipt,receiptPath,sourceCommit,receiptCommit,run};
}
test('derived summary and fundamental signal preserve original receipt and tree',t=>{const f=fixture(t);f.write('summary.json',{updated:true});f.write('2330.json',{...f.report,fundamental_signal:{score:5}});const sha=f.commit(),e=f.build();assert.equal(e.source_commit,f.sourceCommit);assert.equal(e.derived_commit,sha);assert.notEqual(e.original_tree,e.derived_tree);assert.equal(e.prediction_allowed,null);assert.equal(e.publication_verified,false);});
test('unmodified tree remains verifiable',t=>{const f=fixture(t),e=f.build();assert.equal(e.original_tree,e.derived_tree);});
for(const [name,change,pattern] of [
 ['direction score',f=>f.write('2330.json',{...f.report,direction_score:8}),/protected report content/],
 ['technical feature',f=>f.write('2330.json',{...f.report,features:{rsi14:70}}),/protected report content/],
 ['forecast date',f=>f.write('2330.json',{...f.report,forecast_date:'2026-12-10'}),/protected report content/],
 ['stock identity',f=>f.write('2330.json',{...f.report,stock_code:'2303'}),/Invalid derived report identity/],
 ['unknown file',f=>f.write('unknown.json',{}),/Unexpected derived prediction file/],
 ['removed report',f=>fs.unlinkSync(path.join(f.dir,'2330.json')),/changed stock universe/],
 ['additional report',f=>f.write('2303.json',{...f.report,stock_code:'2303'}),/changed stock universe/],
 ['manifest',f=>f.write('manifest.json',{forecast_date_compact:date,generated_reports:1,changed:true}),/changed original evidence/],
 ['readiness',f=>f.write('prediction-data-readiness.json',{ready:false}),/changed original evidence/],
 ['generation status',f=>f.write('generation-status.txt','failed'),/changed original evidence/],
 ['invalid signal',f=>f.write('2330.json',{...f.report,fundamental_signal:42}),/Invalid derived signal/],
 ['tampered receipt',f=>fs.writeFileSync(f.receiptPath,JSON.stringify({...f.receipt,recorded_by_run:'123:1',prediction_allowed:true})),/Original prediction receipt mismatch/]
])test(name+' fails closed',t=>{const f=fixture(t);change(f);f.commit();assert.throws(()=>f.build(),pattern);});
test('null fundamental signal is permitted',()=>assert.equal(assertDerivedReport({stock_code:'2330',direction_score:3},{stock_code:'2330',direction_score:3,fundamental_signal:null},'2330.json'),true));
test('unknown nested report changes are rejected',()=>assert.throws(()=>assertDerivedReport({stock_code:'2330',view:{lead:'a'}},{stock_code:'2330',view:{lead:'b'}},'2330.json'),/protected report content/));

const validTagSnapshot={schema_version:1,forecast_date:'2026-12-09',base_trade_date:'2026-12-08',evaluation_mode:'live_snapshot',data_as_of:'20261208',registry:{},tag_classifications:{},strategy_classifications:{}};
test('audited tag snapshot is a date-scoped derived artifact',t=>{const f=fixture(t);f.write('tag-strategy-snapshot.json',validTagSnapshot);f.commit();assert.equal(f.build().classification,'derived_dashboard_revision');});
for(const [name,change,pattern] of [
 ['forecast date',{forecast_date:'2026-12-10'},/tag snapshot identity/],
 ['base date',{base_trade_date:'2026-12-07'},/tag snapshot identity/],
 ['live cutoff',{data_as_of:'20261209'},/tag snapshot cutoff/],
 ['mode',{evaluation_mode:'unknown'},/tag snapshot cutoff/],
 ['schema',{registry:[]},/tag snapshot schema/],
])test('tag snapshot '+name+' fails closed',t=>{const f=fixture(t);f.write('tag-strategy-snapshot.json',{...validTagSnapshot,...change});f.commit();assert.throws(()=>f.build(),pattern);});

test('date-matched research replay is not an original forecast change',t=>{const f=fixture(t);f.write('replay.json',{replay_schema_version:'1.1.0',prediction_date:'2026-12-09',actual_trade_date:'2026-12-09'});f.commit();assert.equal(f.build().publication_verified,false);});
test('wrong replay date fails closed',t=>{const f=fixture(t);f.write('replay.json',{replay_schema_version:'1.1.0',prediction_date:'2026-12-09',actual_trade_date:'2026-12-10'});f.commit();assert.throws(()=>f.build(),/Invalid replay artifact identity/);});
test('V2 replay exclusion does not hide report edits',()=>{const prefix='data_predictions_v2/'+date+'/',replay=prefix+'replay-v2.json',report=prefix+'2330.json';const git=()=>JSON.stringify({replay_version:'1.0.0',prediction_date:'2026-12-09',actual_trade_date:'2026-12-09'});assert.equal(withoutVerifiedReplay({date,version:'v2',head:'HEAD',changed:replay+'\n'+report,git}),report);});
