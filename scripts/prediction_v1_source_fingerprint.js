'use strict';
// Hash exact V1 input bytes in deterministic order, independent of the mutable environment.
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {parseDate}=require('./lib/twse_trading_day');
function fingerprintV1({date,root=path.resolve(__dirname,'..')}){
 parseDate(date);
 const dir=path.join(root,'data_predictions',date);
 const manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json'),'utf8'));
 if(String(manifest.forecast_date_compact||manifest.forecast_date||'').replaceAll('-','')!==date)throw Error('V1 manifest date mismatch');
 const files=fs.readdirSync(dir,{withFileTypes:true}).filter(e=>/^\d{4,6}\.json$/.test(e.name)).sort((a,b)=>a.name.localeCompare(b.name));
 if(!Number.isSafeInteger(manifest.generated_reports)||manifest.generated_reports<1||files.length!==manifest.generated_reports)throw Error('V1 report count mismatch');
 const hash=createHash('sha256');
 const add=(name,bytes)=>{hash.update(JSON.stringify([name,bytes.length]));hash.update(bytes);};
 for(const name of ['manifest.json','generation-status.txt','prediction-data-readiness.json']){
  const file=path.join(dir,name);
  if(!fs.lstatSync(file).isFile())throw Error('Invalid V1 evidence file '+name);
  const bytes=fs.readFileSync(file);
  if(name==='generation-status.txt'&&bytes.toString('utf8').trim()!=='success')throw Error('V1 generation not successful');
  add(name,bytes);
 }
 for(const entry of files){
  if(!entry.isFile())throw Error('Invalid V1 report file '+entry.name);
  const bytes=fs.readFileSync(path.join(dir,entry.name));
  const report=JSON.parse(bytes.toString('utf8'));
  if(String(report.stock_code)!==entry.name.slice(0,-5)||String(report.forecast_date||'').replaceAll('-','')!==date)throw Error('V1 report identity mismatch '+entry.name);
  add(entry.name,bytes);
 }
 return {schema_version:1,forecast_date:date,report_count:files.length,sha256:hash.digest('hex')};
}
if(require.main===module){try{console.log(JSON.stringify(fingerprintV1({date:process.argv[2]})));}catch(e){console.error(e.message);process.exitCode=1;}}
module.exports={fingerprintV1};
