'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const [dir,anchor,date,base]=process.argv.slice(2);
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const passes=[1,2].map(n=>{
 const status=fs.readFileSync(path.join(dir,'status-'+n),'utf8').trim();
 const file=path.join(dir,'hashes-'+n+'.json');
 if(status!=='completed'||!fs.existsSync(file))return {status};
 const bytes=fs.readFileSync(file),p=JSON.parse(bytes);
 if(p.anchor!==anchor||p.date!==date||p.base!==base)throw Error('Identity mismatch');
 return {status,sha256:sha(JSON.stringify(p.inventory)),inventory:p.inventory};
});
const equal=passes.every(p=>p.status==='completed')&&passes[0].sha256===passes[1].sha256;
const result={anchor,date,base,passes:passes.map(({status,sha256})=>({status,sha256})),outputs_match:equal,full_pit_verified:false,publication_status:'DELAYED_RESEARCH'};
fs.writeFileSync(path.join(dir,'comparison.json'),JSON.stringify(result,null,2));
console.log(JSON.stringify(result,null,2));
