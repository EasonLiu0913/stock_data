'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {check}=require('../scripts/check_pocket_00981a_publication');
const date='20261207',file='00981A_holdings_'+date+'.json';
function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pocket-publication-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const local={etfId:'00981A',source:'Pocket',fetchedAt:'2026-12-07T15:36:26Z',summary:{date,totalRows:1},holdings:[{date,symbol:'2330'}]};
 const bytes=Buffer.from(JSON.stringify(local));
 fs.writeFileSync(path.join(dir,file),bytes);
 const sha256=crypto.createHash('sha256').update(bytes).digest('hex');
 const index={schemaVersion:1,etfId:'00981A',mode:'DERIVED_FROM_EXISTING_SNAPSHOTS',entries:{[date]:{file,sha256,rows:1,source:local.source,fetchedAt:local.fetchedAt}}};
 const calls=[];
 const run=(first,second)=>check({date,dir,fetcher:async(url,options)=>{
  calls.push(url);assert.equal(options.redirect,'error');assert.equal(options.cache,'no-store');
  const next=calls.length===1?first:second;
  if(next instanceof Error)throw next;
  return next;
 }});
 return {dir,bytes,sha256,index,calls,run};
}
const json=x=>new Response(JSON.stringify(x));
const status=n=>new Response(null,{status:n});
test('published index and exact bytes match',async t=>{
 const f=fixture(t);const r=await f.run(json(f.index),new Response(f.bytes));
 assert.equal(r.status,'SYNCED');assert.equal(r.sha256,f.sha256);assert.equal(f.calls.length,2);
 assert.ok(f.calls[1].endsWith(file));
});
test('index HTTP 404 requests repair',async t=>{const f=fixture(t);assert.equal((await f.run(status(404))).reason,'index_missing');});
test('malformed index requests repair',async t=>{const f=fixture(t);assert.equal((await f.run(new Response('not JSON'))).reason,'index_invalid_json');});
test('wrong schema requests repair',async t=>{const f=fixture(t);f.index.schemaVersion=2;assert.equal((await f.run(json(f.index))).reason,'index_invalid');});
for(const key of ['file','sha256','rows','source','fetchedAt']){
 test('index mismatch '+key+' requests repair',async t=>{const f=fixture(t);f.index.entries[date][key]='wrong';const r=await f.run(json(f.index));assert.equal(r.status,'REPAIR');assert.equal(r.reason,'index_target_mismatch');assert.equal(f.calls.length,1);});
}
test('missing date requests repair',async t=>{const f=fixture(t);delete f.index.entries[date];assert.equal((await f.run(json(f.index))).status,'REPAIR');});
test('missing snapshot requests repair',async t=>{const f=fixture(t);assert.equal((await f.run(json(f.index),status(404))).reason,'snapshot_missing');});
test('modified snapshot bytes request repair even when index matches',async t=>{const f=fixture(t);assert.equal((await f.run(json(f.index),new Response(Buffer.concat([f.bytes,Buffer.from(' ')])))).reason,'snapshot_hash_mismatch');});
for(const n of [403,429,500,502,503]){
 test('index HTTP '+n+' defers without repair',async t=>{const f=fixture(t);const r=await f.run(status(n));assert.equal(r.status,'DEFER');assert.equal(f.calls.length,1);});
 test('snapshot HTTP '+n+' defers without repair',async t=>{const f=fixture(t);assert.equal((await f.run(json(f.index),status(n))).status,'DEFER');});
}
test('network failure defers',async t=>{const f=fixture(t);assert.equal((await f.run(new TypeError('network'))).status,'DEFER');});
test('invalid local date fails before network',async t=>{const f=fixture(t);await assert.rejects(check({date:'../bad',dir:f.dir,fetcher:()=>{throw Error('unexpected request');}}),/Invalid target date/);});
test('invalid local snapshot fails before network',async t=>{const f=fixture(t);fs.writeFileSync(path.join(f.dir,file),'{}');await assert.rejects(f.run(json(f.index)),/Invalid durable snapshot/);assert.equal(f.calls.length,0);});
test('missing local snapshot fails before network',async t=>{const f=fixture(t);fs.unlinkSync(path.join(f.dir,file));await assert.rejects(f.run(json(f.index)),/ENOENT/);assert.equal(f.calls.length,0);});
