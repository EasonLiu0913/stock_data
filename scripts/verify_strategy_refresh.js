'use strict';
const {isDeepStrictEqual:equal}=require('node:util');
const {createHash}=require('node:crypto');
const dashboards=new Set(['summary.json','group-summary.json','industry-summary.json','tag-strategy-snapshot.json']);
const derived=['generated_at','group_summary','formal_strategy_classifications','market_rebound_readiness',
 'disposition_stock_annotation','tag_classifications','strategy_classifications','tag_strategy_snapshot',
 'group_summary_strategy_source','market_constraints','strategy_tag_source_metadata','tag_registry',
 'strategy_registry_v2','strategy_classifications_v2','strategy_snapshot_metadata'];
const annotations=['disposition_data_complete','disposition_stock_status','prediction_tags','prediction_tag_metrics',
 'prediction_strategy_details','strategy_tag_features','atomic_tags','unavailable_atomic_tags',
 'registered_strategy_matches','unavailable_registered_strategies','fundamental_signal',
 'is_disposition_stock','strategy_tags','prediction_strategies','forecast_source_sha256'];
function omit(value,keys){
 const result={...value};
 for(const key of keys)delete result[key];
 return result;
}
// The strategy renderer can omit embedded lineage. Its authoritative files
// and every individual report must still be identical to the receipt tree.
function verifyStrategyRefresh({date,commit,head,changed,git}){
 const prefix='data_predictions/'+date+'/';
 const files=changed.split('\n');
 if(!files.every(f=>f.startsWith(prefix)&&dashboards.has(f.slice(prefix.length))))return false;
 const run=args=>git('git',args,{encoding:'utf8',maxBuffer:64*1024*1024});
 const read=(ref,name)=>JSON.parse(run(['show',ref+':'+prefix+name]));
 const before=read(commit,'summary.json'),after=read(head,'summary.json');
 const day=before.forecast_date;
 if(day.replaceAll('-','')!==date||!Array.isArray(before.stocks)||!before.stocks.length||
    !Array.isArray(after.stocks)||before.stocks.length!==after.stocks.length)return false;
 for(const file of files){
  const doc=read(head,file.slice(prefix.length));
  if(doc.forecast_date!==day||doc.base_trade_date!==before.base_trade_date)return false;
 }
 const skip=[...derived,'stocks'];
 for(const key of ['market_environment','prediction_input_lineage'])if(!Object.hasOwn(after,key))skip.push(key);
 if(!equal(omit(before,skip),omit(after,skip)))return false;
 const hashes=[];
 for(const [i,row] of after.stocks.entries()){
  const original=before.stocks[i];
  if(!equal(omit(original,annotations),omit(row,annotations)))return false;
  if(row.forecast_source_sha256!==original.forecast_source_sha256){
   if(!/^\d{4,6}$/.test(row.stock_code))return false;
   hashes.push(row);
  }
 }
 // Rebuilt summaries use the exact bytes of the committed report.
 for(let i=0;i<hashes.length;i+=32){
  const rows=hashes.slice(i,i+32);
  const input=rows.map(r=>commit+':'+prefix+r.stock_code+'.json\n').join('');
  const bytes=git('git',['cat-file','--batch'],{input,maxBuffer:64*1024*1024});
  let pos=0;
  for(const row of rows){
   const end=bytes.indexOf(10,pos);
   const match=/^[a-f0-9]{40} blob (\d+)$/.exec(bytes.toString('ascii',pos,end));
   if(!match)return false;
   const stop=end+1+Number(match[1]);
   if(bytes[stop]!==10||createHash('sha256').update(bytes.subarray(end+1,stop)).digest('hex')!==row.forecast_source_sha256)return false;
   pos=stop+1;
  }
  if(pos!==bytes.length)return false;
 }
 return true;
}
module.exports={verifyStrategyRefresh};
