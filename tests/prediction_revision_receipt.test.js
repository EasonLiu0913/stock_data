'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {buildReceipt,readCommittedReceipt,buildDelayedReceipt}=require('../scripts/prediction_revision_receipt');
const {sha256}=require('../scripts/market_environment_lib');
const date='20261209',base='20261208',commit='a'.repeat(40);
function fixture(final=false){
 const time=final?'06:10':'01:10',us=final?'20261208':'20261207';
 const payload={forecast_date_compact:date,base_trade_date_compact:base,generated_at:'2026-12-09T'+time+':00+08:00',information_cutoff:'2026-12-09T'+time+':00+08:00',historical_reconstruction:false,data_freshness:{status:'fresh',expected_us_market_date:us,actual_us_market_date:us,source_collection_date:us}};
 const environment={...payload,snapshot_hash:sha256(payload)};
 const manifest={forecast_date_compact:date,base_trade_date:'2026-12-08',prediction_mode:'prospective',generated_reports:1052,generated_at:'2026-12-09T'+(final?'08:30':'02:00')+':00+08:00',decision_cutoff:'2026-12-09T09:00:00+08:00',market_environment:{snapshot_hash:environment.snapshot_hash}};
 const readiness={forecast_date:date,base_trade_date:base,checked_at:manifest.generated_at,ready:true,stale_fallback_allowed:false,sources:Object.fromEntries(['price_sma','institutional','margin','broker','twse_index','market_news'].map(k=>[k,{required:true,status:'fresh',expected_date:base,actual_date:base}]))};
 return {date,version:'v1',commit,manifest,environment,readiness,generationStatus:'success'};
}
function rehash(f){const {snapshot_hash,...payload}=f.environment;f.environment.snapshot_hash=sha256(payload);f.manifest.market_environment.snapshot_hash=f.environment.snapshot_hash;}
test('preliminary receipt preserves early US session and exact commit',()=>{const r=buildReceipt(fixture());assert.equal(r.prediction_stage,'preliminary');assert.equal(r.us_market_date,'20261207');assert.equal(r.final_expected_us_market_date,'20261208');assert.equal(r.source_commit,commit);assert.equal(r.generated_reports,1052);assert.equal(r.prediction_allowed,null);assert.equal(r.publication_verified,false);});
test('final receipt uses latest eligible US session',()=>{const r=buildReceipt(fixture(true));assert.equal(r.prediction_stage,'final');assert.equal(r.us_market_date,'20261208');});
test('V2 receipt preserves version identity',()=>assert.equal(buildReceipt({...fixture(true),version:'v2'}).version,'v2'));
for(const [name,mutate,pattern] of [
 ['invalid version',f=>f.version='v3',/version or commit/],
 ['short commit',f=>f.commit='abc123',/version or commit/],
 ['forecast mismatch',f=>f.manifest.forecast_date_compact='20261210',/date mismatch/],
 ['same base date',f=>f.manifest.base_trade_date=date,/date mismatch/],
 ['historical mode',f=>f.manifest.prediction_mode='historical',/prospective/],
 ['failed generation',f=>f.generationStatus='failed',/successful/],
 ['zero reports',f=>f.manifest.generated_reports=0,/successful/],
 ['invalid count',f=>f.manifest.generated_reports=1.5,/successful/],
 ['wrong cutoff',f=>f.manifest.decision_cutoff='2026-12-09T09:01:00+08:00',/timestamps/],
 ['generated at open',f=>f.manifest.generated_at='2026-12-09T09:00:00+08:00',/timestamps/],
 ['environment generated after prediction',f=>f.environment.generated_at='2026-12-09T03:00:00+08:00',/timestamps/],
 ['future information cutoff',f=>f.environment.information_cutoff='2026-12-09T03:00:00+08:00',/timestamps/],
 ['readiness checked later',f=>f.readiness.checked_at='2026-12-09T03:00:00+08:00',/timestamps/],
 ['invalid timestamp',f=>f.manifest.generated_at='bad',/timestamps/],
 ['historical environment',f=>f.environment.historical_reconstruction=true,/identity or PIT/],
 ['tampered environment',f=>f.environment.extra='changed',/hash mismatch/],
 ['wrong manifest hash',f=>f.manifest.market_environment.snapshot_hash='wrong',/hash mismatch/],
 ['readiness false',f=>f.readiness.ready=false,/readiness/],
 ['stale fallback',f=>f.readiness.stale_fallback_allowed=true,/readiness/],
 ['missing source',f=>delete f.readiness.sources.broker,/readiness/],
 ['wrong source date',f=>f.readiness.sources.margin.actual_date='20261207',/readiness/],
 ['wrong US session',f=>{f.environment.data_freshness.actual_us_market_date='20261206';rehash(f);},/US session/],
 ['postclose stale session',f=>{f.environment.generated_at='2026-12-09T06:00:00+08:00';f.environment.information_cutoff=f.environment.generated_at;f.manifest.generated_at='2026-12-09T08:30:00+08:00';rehash(f);},/US session/]
])test(name+' fails closed',()=>{const f=fixture();mutate(f);assert.throws(()=>buildReceipt(f),pattern);});
test('receipt reads all four inputs from same exact Git commit',()=>{const f=fixture();const calls=[];const git=(cmd,args)=>{assert.equal(cmd,'git');assert.equal(args[0],'show');assert.ok(args[1].startsWith(commit+':'));calls.push(args[1]);if(args[1].endsWith('/market_environment.json'))return JSON.stringify(f.environment);if(args[1].endsWith('/manifest.json'))return JSON.stringify(f.manifest);if(args[1].endsWith('/prediction-data-readiness.json'))return JSON.stringify(f.readiness);return 'success\n';};assert.deepEqual(readCommittedReceipt({date,version:'v1',commit,git}),buildReceipt(f));assert.equal(calls.length,4);});
test('missing committed file aborts receipt',()=>assert.throws(()=>readCommittedReceipt({date,version:'v1',commit,git:()=>{throw Error('missing committed file');}}),/missing committed file/));

function delayedFixture(){
 const f=fixture(true);
 Object.assign(f.manifest,{publication_status:'DELAYED_PREOPEN',prediction_mode:'delayed_reconstruction',generated_at:'2026-12-09T11:30:00+08:00',research_only:false,pit_verified:true,eligible_for_model_performance:true,eligible_for_preopen_performance:false,input_closure_sha256:'b'.repeat(64)});
 f.readiness.checked_at='2026-12-09T11:00:00+08:00';
 for(const source of Object.values(f.readiness.sources))source.sha256='c'.repeat(64);
 f.authorization={forecast_date:date,base_trade_date:base,version:f.version,source_commit:commit,manifest_hash:sha256(f.manifest),readiness_hash:sha256(f.readiness),environment_hash:f.environment.snapshot_hash,input_closure_sha256:f.manifest.input_closure_sha256,full_model_input_closure_verified:true,downstream_input_closure_verified:true,prediction_allowed:true};
 // Synthetic trusted verifier for interface unit test only; not a production grant.
 f.verifyAuthorization=({authorization,binding})=>authorization===f.authorization&&binding.source_commit===commit;
 return f;
}
test('delayed receipt preserves real time and excludes prospective trading performance',()=>{const f=delayedFixture();const r=buildDelayedReceipt(f);assert.equal(r.publication_status,'DELAYED_PREOPEN');assert.equal(r.generated_at,f.manifest.generated_at);assert.equal(r.eligible_for_model_performance,true);assert.equal(r.eligible_for_preopen_performance,false);});
for(const [name,mutate] of [
 ['missing trusted verifier',f=>delete f.verifyAuthorization],
 ['verifier rejects',f=>f.verifyAuthorization=()=>false],
 ['asynchronous verifier is not accepted',f=>f.verifyAuthorization=async()=>true],
 ['no downstream closure',f=>f.authorization.downstream_input_closure_verified=false],
 ['no model closure',f=>f.authorization.full_model_input_closure_verified=false],
 ['wrong committed output',f=>f.authorization.source_commit='d'.repeat(40)],
 ['changed manifest',f=>f.manifest.generated_reports--],
 ['changed readiness',f=>f.readiness.sources.broker.sha256='e'.repeat(64)],
 ['research flags',f=>f.manifest.research_only=true],
 ['false prospective eligibility',f=>f.manifest.eligible_for_preopen_performance=true],
 ['post-cutoff environment',f=>{f.environment.generated_at='2026-12-09T09:01:00+08:00';rehash(f);}],
 ['preliminary US session',f=>{f.environment.data_freshness.actual_us_market_date='20261207';rehash(f);}]
])test('delayed receipt rejects '+name,()=>{const f=delayedFixture();mutate(f);assert.throws(()=>buildDelayedReceipt(f));});

const {readCommittedDelayedReceipt}=require('../scripts/prediction_revision_receipt');
const {generateKeyPairSync,createHash,sign}=require('node:crypto');
const {canonical}=require('../scripts/verify_delayed_publication_authorization');
const testKeys=generateKeyPairSync('ed25519');
const digest=b=>createHash('sha256').update(b).digest('hex');
function committedDelayedFixture(){
 const f=delayedFixture();
 f.manifest.generated_reports=1;
 f.readiness.pre_cutoff_anchor='e'.repeat(40);
 const prefix='data_predictions/'+date+'/';
 const downstream='data_prediction_analysis/delayed-publication/'+date+'/downstream.json';
 const files=new Map();
 const put=(p,v)=>files.set(p,Buffer.from(JSON.stringify(v)));
 put(prefix+'manifest.json',f.manifest);
 put(prefix+'prediction-data-readiness.json',f.readiness);
 put('data_market_environment/'+date+'/market_environment.json',f.environment);
 files.set(prefix+'generation-status.txt',Buffer.from('success\n'));
 put(prefix+'2330.json',{stock_code:'2330',forecast_date:date,base_trade_date:base,publication_status:'DELAYED_PREOPEN',research_only:false,pit_verified:true,eligible_for_preopen_performance:false,eligible_for_model_performance:true,direction_score:75});
 put(downstream,{forecast_date:date,base_trade_date:base,publication_status:'DELAYED_PREOPEN',eligible_for_preopen_performance:false,stocks:['2330']});
 const authorization={...f.authorization,manifest_hash:sha256(f.manifest),readiness_hash:sha256(f.readiness),reports_sha256:digest(JSON.stringify([['2330.json',digest(files.get(prefix+'2330.json'))]])),downstream_sha256:digest(files.get(downstream)),pre_cutoff_anchor:f.readiness.pre_cutoff_anchor,decision_cutoff:f.manifest.decision_cutoff,authorized_at:'2026-12-09T12:00:00+08:00',authority_key_id:digest(testKeys.publicKey.export({type:'spki',format:'der'}))};
 authorization.signature=sign(null,canonical(authorization),testKeys.privateKey).toString('base64');
 const git=(cmd,args)=>{
  assert.equal(cmd,'git');
  if(args[0]==='ls-tree'){assert.equal(args[3],commit);return [...files.keys()].filter(p=>p.startsWith(prefix)).join('\n');}
  assert.equal(args[0],'show');assert.ok(args[1].startsWith(commit+':'));
  const b=files.get(args[1].slice(commit.length+1));if(!b)throw Error('Missing committed file');return b;
 };
 return {args:{date,version:'v1',commit,authorization,publicKey:testKeys.publicKey.export({type:'spki',format:'pem'}),git,now:Date.parse('2026-12-09T13:00:00+08:00')},files,prefix,downstream};
}
test('committed delayed receipt verifies signed exact stock and downstream bytes',()=>{
 const f=committedDelayedFixture(),receipt=readCommittedDelayedReceipt(f.args);
 assert.equal(receipt.publication_verified,true);assert.equal(receipt.eligible_for_preopen_performance,false);
 assert.equal(receipt.generated_reports,1);assert.equal(receipt.source_commit,commit);
});
for(const [name,mutate] of [
 ['tampered stock score',f=>{const p=f.prefix+'2330.json';const row=JSON.parse(f.files.get(p));row.direction_score=76;f.files.set(p,Buffer.from(JSON.stringify(row)));}],
 ['tampered strategy bundle',f=>{const row=JSON.parse(f.files.get(f.downstream));row.stocks=[];f.files.set(f.downstream,Buffer.from(JSON.stringify(row)));}],
 ['missing stock',f=>f.files.delete(f.prefix+'2330.json')],
 ['missing strategy bundle',f=>f.files.delete(f.downstream)],
 ['no independent key',f=>delete f.args.publicKey],
 ['wrong anchor',f=>f.args.authorization.pre_cutoff_anchor='f'.repeat(40)],
 ['research stock flags',f=>{const p=f.prefix+'2330.json';const row=JSON.parse(f.files.get(p));row.research_only=true;f.files.set(p,Buffer.from(JSON.stringify(row)));}]
])test('committed delayed receipt rejects '+name,()=>{const f=committedDelayedFixture();mutate(f);assert.throws(()=>readCommittedDelayedReceipt(f.args));});

const {planAuthorizedDelayedPair}=require('../scripts/plan_authorized_delayed_pair');
function pairFixture(){
 const f=committedDelayedFixture(), parent='d'.repeat(40),v2='data_predictions_v2/'+date+'/';
 for(const [p,b] of [...f.files])if(p.startsWith(f.prefix))f.files.set(v2+p.slice(f.prefix.length),b);
 const a2={...f.args.authorization,version:'v2'};
 a2.signature=sign(null,canonical(a2),testKeys.privateKey).toString('base64');
 const state={parent,main:parent,baseFiles:[],extraChanges:[]};
 const scoped=()=>[...f.files.keys()].filter(p=>!p.startsWith('data_market_environment/'));
 const git=(cmd,args)=>{
  assert.equal(cmd,'git');
  if(args[0]==='rev-list')return commit+' '+state.parent+'\n';
  if(args[0]==='ls-remote')return state.main+'\trefs/heads/main\n';
  if(args[0]==='diff')return [...scoped().map(p=>'A\0'+p+'\0'),...state.extraChanges].join('');
  if(args[0]==='ls-tree'){
   if(args.includes(parent))return state.baseFiles.map(p=>p+'\0').join('');
   if(args.includes('--name-only'))return [...f.files.keys()].filter(p=>p.startsWith(args.at(-1))).join('\n');
   return scoped().map(p=>'100644 blob '+'f'.repeat(40)+'\t'+p+'\0').join('');
  }
  return f.args.git(cmd,args);
 };
 return {f,state,v2,args:{date,baseCommit:parent,candidateCommit:commit,authorizations:{v1:f.args.authorization,v2:a2},publicKey:f.args.publicKey,now:f.args.now,git}};
}
test('authorized detached pair plans both versions without publication',()=>{
 const p=planAuthorizedDelayedPair(pairFixture().args);
 assert.equal(p.status,'AUTHORIZED_PAIR_PLAN');assert.equal(p.published,false);
 assert.deepEqual(p.stock_codes,['2330']);assert.equal(p.report_count_per_version,1);
 assert.equal(p.receipts.v1.publication_verified,true);assert.equal(p.receipts.v2.publication_verified,true);
 assert.equal(p.receipts.v2.eligible_for_preopen_performance,false);
});
for(const [name,mutate,pattern] of [
 ['remote main moved',p=>p.state.main='1'.repeat(40),/Remote main moved/],
 ['wrong candidate parent',p=>p.state.parent='1'.repeat(40),/expected main parent/],
 ['existing target files',p=>p.state.baseFiles.push(p.f.prefix+'2330.json'),/cannot be overwritten/],
 ['missing V2 authorization',p=>delete p.args.authorizations.v2,/Both independent/],
 ['different stock universe',p=>{p.f.files.set(p.v2+'2317.json',p.f.files.get(p.v2+'2330.json'));p.f.files.delete(p.v2+'2330.json');},/stock universes differ/],
 ['unrelated file change',p=>p.state.extraChanges.push('M\0.github/workflows/youtube.yml\0'),/Unapproved candidate diff/],
 ['unexpected candidate data',p=>p.f.files.set(p.v2+'extra.json',Buffer.from('{}')), /Unapproved candidate tree/],
 ['tampered V2 report',p=>{const path=p.v2+'2330.json';const row=JSON.parse(p.f.files.get(path));row.direction_score=1;p.f.files.set(path,Buffer.from(JSON.stringify(row)));},/authorization|signature/i]
])test('authorized pair rejects '+name,()=>{const p=pairFixture();mutate(p);assert.throws(()=>planAuthorizedDelayedPair(p.args),pattern);});

const {publishAuthorizedDelayedPair}=require('../scripts/publish_authorized_delayed_pair');
const pairFs=require('node:fs'),pairPath=require('node:path'),pairOs=require('node:os');
const {execFileSync:pairExec}=require('node:child_process');
function realPairFixture(t){
 const root=pairFs.mkdtempSync(pairPath.join(pairOs.tmpdir(),'delayed-pair-test-'));
 t.after(()=>pairFs.rmSync(root,{recursive:true,force:true}));
 const remote=pairPath.join(root,'remote.git'),work=pairPath.join(root,'work');
 pairFs.mkdirSync(work);
 const git=(cmd,argv,opts={})=>pairExec(cmd,argv,{cwd:work,stdio:['pipe','pipe','pipe'],...opts});
 const run=(...argv)=>String(git('git',argv,{encoding:'utf8'})).trim();
 run('init','--bare',remote);run('init','-b','main');run('config','user.name','Synthetic test');run('config','user.email','test@example.invalid');run('config','commit.gpgsign','false');run('remote','add','origin',remote);
 const p=pairFixture();
 const put=(path,bytes)=>{const abs=pairPath.join(work,path);pairFs.mkdirSync(pairPath.dirname(abs),{recursive:true});pairFs.writeFileSync(abs,bytes);};
 for(const [path,bytes] of p.f.files)if(path.startsWith('data_market_environment/'))put(path,bytes);
 run('add','.');run('commit','-m','Base environment');const base=run('rev-parse','HEAD');run('push','origin','main');
 run('checkout','--detach');
 for(const [path,bytes] of p.f.files)if(!path.startsWith('data_market_environment/'))put(path,bytes);
 run('add','.');run('commit','-m','Detached candidate');const candidate=run('rev-parse','HEAD');
 const authorizations=Object.fromEntries(['v1','v2'].map(version=>{
  const a={...p.args.authorizations[version],source_commit:candidate};
  a.signature=sign(null,canonical(a),testKeys.privateKey).toString('base64');return [version,a];
 }));
 const args={...p.args,baseCommit:base,candidateCommit:candidate,authorizations,git};
 const remoteMain=()=>run('ls-remote','--refs','origin','refs/heads/main').split('\t')[0];
 return {args,run,git,remote,work,base,candidate,remoteMain,put};
}
test('real Git dry run does not update remote or index',t=>{
 const f=realPairFixture(t),index=f.run('write-tree'),res=publishAuthorizedDelayedPair(f.args);
 assert.equal(res.published,false);assert.equal(f.remoteMain(),f.base);
 assert.equal(f.run('write-tree'),index);assert.equal(f.run('rev-parse','HEAD'),f.candidate);
});
test('real Git publication sends both versions plus independent proof in one ref update',t=>{
 const f=realPairFixture(t);
 f.put('unrelated-staged.txt','keep');f.run('add','unrelated-staged.txt');const index=f.run('write-tree');
 const res=publishAuthorizedDelayedPair({...f.args,apply:true});
 assert.equal(res.published,true);assert.equal(f.remoteMain(),res.publication_commit);
 assert.equal(f.run('rev-parse',res.publication_commit+'^'),f.candidate);
 assert.equal(f.run('rev-parse',f.candidate+'^'),f.base);
 assert.equal(f.run('write-tree'),index);assert.equal(f.run('rev-parse','HEAD'),f.candidate);
 assert.equal(f.run('show',res.publication_commit+':data_predictions/'+date+'/2330.json'),f.run('show',f.candidate+':data_predictions/'+date+'/2330.json'));
 assert.equal(f.run('show',res.publication_commit+':data_predictions_v2/'+date+'/2330.json'),f.run('show',f.candidate+':data_predictions_v2/'+date+'/2330.json'));
 const proof=JSON.parse(f.run('show',res.publication_commit+':'+res.proof_path));
 assert.equal(proof.candidate_commit,f.candidate);assert.deepEqual(proof.authorizations,f.args.authorizations);
 assert.equal(proof.receipts.v2.eligible_for_preopen_performance,false);
 assert.throws(()=>publishAuthorizedDelayedPair({...f.args,apply:true}),/Remote main moved/);
});
test('real Git lease rejects a competing update occurring immediately before push',t=>{
 const f=realPairFixture(t),tree=f.run('rev-parse',f.base+'^{tree}'),other=f.run('commit-tree',tree,'-p',f.base,'-m','Concurrent main writer');
 const git=(cmd,argv,opts)=>{
  if(argv[0]==='push'){
   f.run('push','origin',other+':refs/heads/main');
  }
  return f.git(cmd,argv,opts);
 };
 assert.throws(()=>publishAuthorizedDelayedPair({...f.args,git,apply:true}));
 assert.equal(f.remoteMain(),other);
 assert.equal(f.run('rev-parse','HEAD'),f.candidate);
});
test('real Git invalid signature leaves main untouched',t=>{
 const f=realPairFixture(t);f.args.authorizations.v2.signature='A'.repeat(86)+'==';
 assert.throws(()=>publishAuthorizedDelayedPair({...f.args,apply:true}),/authorization/i);
 assert.equal(f.remoteMain(),f.base);
});

const dailyWorkflow=pairFs.readFileSync(pairPath.join(__dirname,'../.github/workflows/daily-stock-prediction.yml'),'utf8');
const authorizedJob=dailyWorkflow.split('\n  authorized_delayed_publication:\n')[1];
test('daily workflow preserves all 30 slots and isolates manual authorization mode',()=>{
 assert.equal((dailyWorkflow.match(/^    - cron:/gm)||[]).length,30);
 assert.match(dailyWorkflow,/generate_v1:\n    if: github\.event_name != 'workflow_dispatch' \|\| inputs\.delayed_publication_mode == 'none'/);
 assert.match(authorizedJob,/if: github\.event_name == 'workflow_dispatch' && \(inputs\.delayed_publication_mode == 'plan' \|\| inputs\.delayed_publication_mode == 'publish'\)/);
 assert.match(authorizedJob,/environment: delayed-prediction-publication/);
 assert.match(authorizedJob,/permissions:\n      contents: write/);
 assert.match(authorizedJob,/ref: main\n/);
 assert.match(authorizedJob,/git fetch --no-tags --no-recurse-submodules origin "\$CANDIDATE_COMMIT"/);
 assert.doesNotMatch(authorizedJob,/git (checkout|switch|reset)/);
 assert.match(authorizedJob,/apply:process\.env\.MODE==='publish'/);
});
const gate=authorizedJob.split('      - name: Require main and explicitly provisioned trust')[1].split('      - uses: actions/checkout')[0].split('        run: |\n')[1].split('\n').map(l=>l.replace(/^          /,'')).join('\n');
function executeGate(overrides={}){
 const env={...process.env,GITHUB_REF:'refs/heads/main',MODE:'plan',ENABLED:'true',TRUSTED_PUBLIC_KEY:'synthetic gate-only key',FORECAST_DATE:date,BASE_COMMIT:'d'.repeat(40),CANDIDATE_COMMIT:commit,AUTHORIZATIONS:'{}',FORCE_V1:'false',FORCE_V2:'false',FORCE_ENVIRONMENT:'false',...overrides};
 return pairExec('bash',['-c',gate],{env,stdio:['pipe','pipe','pipe']});
}
test('manual workflow gate allows configured plan but never authorizes signatures itself',()=>assert.doesNotThrow(()=>executeGate()));
for(const [name,overrides] of [
 ['default disabled',{ENABLED:''}],
 ['absent public key',{TRUSTED_PUBLIC_KEY:''}],
 ['non-main ref',{GITHUB_REF:'refs/heads/test'}],
 ['forced V1',{FORCE_V1:'true'}],
 ['forced V2',{FORCE_V2:'true'}],
 ['forced environment',{FORCE_ENVIRONMENT:'true'}],
 ['invalid candidate SHA',{CANDIDATE_COMMIT:'--all'}],
 ['empty authorizations',{AUTHORIZATIONS:''}]
])test('manual workflow gate rejects '+name,()=>assert.throws(()=>executeGate(overrides)));
