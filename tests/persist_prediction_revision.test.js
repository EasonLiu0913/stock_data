'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {persistRevision}=require('../scripts/persist_prediction_revision');
const date='20261209',commit='a'.repeat(40);
function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'revision-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const calls=[];
 const receipt={forecast_date:date,version:'v1',source_commit:commit,environment_hash:'example',prediction_allowed:null};
 return {args:{date,version:'v1',commit,runId:'123:1',root,git:(cmd,args,options)=>{calls.push({cmd,args,options});},read:()=>({...receipt})},calls,receipt};
}
test('creates receipt in independent runtime directory',t=>{
 const {args,calls}=fixture(t);const r=persistRevision(args);
 assert.equal(r.status,'CREATED');assert.equal(r.file,'runtime/prediction-revisions/'+date+'/v1/'+commit+'.json');
 assert.equal(JSON.parse(fs.readFileSync(path.join(args.root,r.file))).recorded_by_run,'123:1');
 assert.deepEqual(calls[0].args,['merge-base','--is-ancestor',commit,'origin/main']);
});
test('same commit retry preserves original bytes and run identity',t=>{
 const {args}=fixture(t);const a=persistRevision(args),file=path.join(args.root,a.file),before=fs.readFileSync(file);
 const b=persistRevision({...args,runId:'456:2'});
 assert.equal(b.status,'ALREADY_RECORDED');assert.equal(b.receipt.recorded_by_run,'123:1');assert.deepEqual(fs.readFileSync(file),before);
});
test('conflicting existing receipt is never overwritten',t=>{
 const {args,receipt}=fixture(t);const a=persistRevision(args),file=path.join(args.root,a.file),before=fs.readFileSync(file);
 assert.throws(()=>persistRevision({...args,read:()=>({...receipt,environment_hash:'changed'})}),/conflicts/);
 assert.deepEqual(fs.readFileSync(file),before);
});
test('truncated receipt fails closed without overwriting',t=>{
 const {args}=fixture(t);const a=persistRevision(args),file=path.join(args.root,a.file);
 fs.writeFileSync(file,'{"broken":');assert.throws(()=>persistRevision(args));assert.equal(fs.readFileSync(file,'utf8'),'{"broken":');
});
test('unreachable commit prevents any write or evidence read',t=>{
 const {args}=fixture(t);let read=false;
 assert.throws(()=>persistRevision({...args,git:()=>{throw Error('not ancestor');},read:()=>{read=true;}}),/not ancestor/);
 assert.equal(read,false);assert.equal(fs.existsSync(path.join(args.root,'runtime')),false);
});
test('missing committed artifact prevents receipt creation',t=>{
 const {args}=fixture(t);assert.throws(()=>persistRevision({...args,read:()=>{throw Error('missing artifact');}}),/missing artifact/);
 assert.equal(fs.existsSync(path.join(args.root,'runtime')),false);
});
for(const [name,over] of [['bad date',{date:'20260230'}],['bad version',{version:'../../v1'}],['short commit',{commit:'abc'}],['bad run identity',{runId:'undefined:undefined'}]]){
 test(name+' rejected before git or write',t=>{const {args,calls}=fixture(t);assert.throws(()=>persistRevision({...args,...over}));assert.equal(calls.length,0);assert.equal(fs.existsSync(path.join(args.root,'runtime')),false);});
}
for(const key of ['forecast_date','version','source_commit']){
 test('receipt identity mismatch '+key,t=>{const {args,receipt}=fixture(t);assert.throws(()=>persistRevision({...args,read:()=>({...receipt,[key]:'wrong'})}),/identity mismatch/);assert.equal(fs.existsSync(path.join(args.root,'runtime')),false);});
}
test('separate revisions do not overwrite each other',t=>{
 const {args,receipt}=fixture(t);const a=persistRevision(args),next='b'.repeat(40);
 const b=persistRevision({...args,commit:next,read:()=>({...receipt,source_commit:next})});
 assert.notEqual(a.file,b.file);assert.ok(fs.existsSync(path.join(args.root,a.file)));assert.ok(fs.existsSync(path.join(args.root,b.file)));
});
