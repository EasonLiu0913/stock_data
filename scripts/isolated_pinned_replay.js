'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const sha=b=>createHash('sha256').update(b).digest('hex');
function safePath(p){return typeof p==='string'&&p.length>0&&!p.includes('\\')&&!p.includes('\0')&&!p.startsWith('/')&&p.split('/').every(s=>s&&s!=='.'&&s!=='..'&&s!=='.git');}
function materialize({repo,commit,files,destination}){
 if(!/^[a-f0-9]{40}$/.test(commit||'')||!Array.isArray(files)||!files.length||new Set(files).size!==files.length||!files.every(safePath))throw Error('Invalid snapshot specification');
 const git=args=>execFileSync('git',['--no-replace-objects',...args],{cwd:repo,maxBuffer:128*1024*1024});
 const tree=new Map(git(['ls-tree','-rz',commit]).toString().split('\0').filter(Boolean).map(line=>{
  const m=/^(100644|100755) blob ([a-f0-9]{40})\t(.+)$/.exec(line);
  return m?[m[3],{mode:m[1],blob:m[2]}]:[null,null];
 }));
 if(fs.existsSync(destination))throw Error('Snapshot destination must be fresh');
 const entries=files.slice().sort().map(file=>{const entry=tree.get(file);if(!entry)throw Error('Missing or nonregular Git file: '+file);return {file,...entry};});
 fs.mkdirSync(destination);
 try{
  const manifest=[];
  for(const {file,mode,blob} of entries){
   const bytes=git(['cat-file','blob',blob]);
   const target=path.join(destination,file);
   fs.mkdirSync(path.dirname(target),{recursive:true});
   fs.writeFileSync(target,bytes,{flag:'wx',mode:mode==='100755'?0o555:0o444});
   manifest.push({file,blob,sha256:sha(bytes)});
  }
  return {commit,files:manifest,sha256:sha(JSON.stringify(manifest))};
 }catch(e){fs.rmSync(destination,{recursive:true,force:true});throw e;}
}
function runIsolated({repo,commit,files,entry,image,args=[]}){
 if(!/^[-a-zA-Z0-9./:_]+@sha256:[a-f0-9]{64}$/.test(image||''))throw Error('Digest-pinned image required');
 if(!safePath(entry)||!files?.includes(entry)||!Array.isArray(args)||!args.every(a=>typeof a==='string'&&!a.includes('\0')))throw Error('Invalid entry or arguments');
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'pinned-isolation-'));
 try{
  const snapshot=path.join(tmp,'snapshot'),out=path.join(tmp,'out');
  const manifest=materialize({repo,commit,files,destination:snapshot});
  fs.mkdirSync(out);
  const command=['run','--rm','--pull=never','--network=none','--read-only','--cap-drop=ALL','--security-opt=no-new-privileges','--pids-limit=128','--memory=4g','--cpus=2','--user',process.getuid()+':'+process.getgid(),'--tmpfs','/tmp:rw,nosuid,nodev,size=256m','--mount','type=bind,src='+snapshot+',dst=/snapshot,readonly','--mount','type=bind,src='+out+',dst=/out','--workdir','/snapshot','--entrypoint','node',image,'/snapshot/'+entry,...args];
  execFileSync('docker',command,{stdio:['ignore','pipe','pipe'],maxBuffer:32*1024*1024,timeout:30*60*1000});
  // Only collect regular files. Never execute container output on the host.
  const outputs=[];
  function walk(dir,rel=''){
   for(const name of fs.readdirSync(dir).sort()){
    const absolute=path.join(dir,name),relative=rel?rel+'/'+name:name;
    const st=fs.lstatSync(absolute);
    if(st.isDirectory())walk(absolute,relative);
    else if(st.isFile())outputs.push({file:relative,sha256:sha(fs.readFileSync(absolute))});
    else throw Error('Nonregular output: '+relative);
   }
  }
  walk(out);
  if(!outputs.length)throw Error('No replay outputs');
  return {schema_version:1,commit,image,entry,args,snapshot:manifest,outputs,
   isolation:'docker_readonly_network_none',full_model_input_closure_verified:false,
   prediction_allowed:false,publication_status:'DELAYED_RESEARCH'};
 }finally{fs.rmSync(tmp,{recursive:true,force:true});}
}
if(require.main===module){try{
 const spec=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
 console.log(JSON.stringify(runIsolated(spec),null,2));
}catch(e){console.error(e.message);process.exitCode=1;}}
module.exports={safePath,materialize,runIsolated};
