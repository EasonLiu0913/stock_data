'use strict';
// Preloaded only for isolated V1/V2 replay. Record actual application-level reads.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {fileURLToPath}=require('node:url');
const root=fs.realpathSync(process.cwd());
const inventory=JSON.parse(fs.readFileSync(process.env.PINNED_READ_INVENTORY,'utf8'));
const originalRead=fs.readFileSync.bind(fs);
const originalRealpath=fs.realpathSync.bind(fs);
const originalWrite=fs.writeFileSync.bind(fs);
const output=process.env.PINNED_READ_REPORT;
const base=process.env.FORECAST_BASE_DATE;
const target=process.env.FORECAST_TARGET_DATE;
const stage=process.env.PINNED_REPLAY_STAGE;
if(!/^20\d{6}$/.test(base)||!/^20\d{6}$/.test(target)||!['v1','v2','strategy'].includes(stage)||!output)throw Error('Invalid replay guard configuration');
const reads=new Map(), missing=new Set(), violations=[];
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const blob=b=>crypto.createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
function deny(msg){violations.push(msg);throw Error('Pinned read guard: '+msg);}
function relative(file){
 if(file instanceof URL)file=fileURLToPath(file);
 if(Buffer.isBuffer(file))file=file.toString();
 if(typeof file!=='string')deny('Non-path read');
 const absolute=path.resolve(file);
 const rel=path.relative(root,absolute);
 if(rel.startsWith('../')||rel==='..'||path.isAbsolute(rel))deny('Outside replay root: '+absolute);
 return {absolute,rel};
}
fs.readFileSync=function(file,...args){
 const {absolute,rel}=relative(file);
 let bytes;
 try{bytes=originalRead(absolute);}catch(e){if(e.code==='ENOENT'){missing.add(rel);throw e;}throw e;}
 if(originalRealpath(absolute)!==absolute)deny('Symlink read: '+rel);
 const digest=sha(bytes);
 if(!reads.has(rel)){
  const expected=inventory.tracked[rel];
  const derived=inventory.derived[rel];
  const researchOutput=['v2','strategy'].includes(stage)&&rel.startsWith('data_predictions_delayed_research/'+target+'/') || /^data_predictions(?:_v2)?_delayed_research\/manifest\.json$/.test(rel);
  if(derived){if(digest!==derived)deny('Derived input changed: '+rel);}
  else if(expected){if(blob(bytes)!==expected)deny('Tracked input changed: '+rel);}
  else if(!researchOutput)deny('Untracked input: '+rel);
  reads.set(rel,{sha256:digest,origin:derived?'approved_derived':expected?'anchor_blob':'replay_output'});
 }else if(reads.get(rel).sha256!==digest)deny('Input changed during replay: '+rel);
 const opt=args[0], encoding=typeof opt==='string'?opt:opt?.encoding;
 return encoding?bytes.toString(encoding):bytes;
};
for(const name of ['readdirSync','existsSync','statSync','lstatSync']){
 const orig=fs[name].bind(fs);
 fs[name]=function(file,...args){relative(file);return orig(file,...args);};
}
process.on('exit',code=>{
 originalWrite(output,JSON.stringify({stage,exit_code:code,reads:Object.fromEntries([...reads].sort(([a],[b])=>a.localeCompare(b))),missing:[...missing].sort(),violations},null,2));
 // Some legacy readers catch errors; the parent must reject any recorded violation.
});
