'use strict';
const {parsePriceNumber,validPriceRow}=require('./prediction_price_readiness');
const fields=['Price','Open','High','Low','Volume','SMA5','SMA20','SMA60'];
function valid(row){
 if(!row)return false;
 const n=k=>parsePriceNumber(row[k]);
 return validPriceRow({close:n('Price'),open:n('Open'),high:n('High'),low:n('Low'),volume:n('Volume')})&&n('SMA5')>0;
}
function compareSma(before,after,base){
 if(!/^20\d{6}$/.test(base)||!before||!after||Array.isArray(before)||Array.isArray(after))throw Error('Invalid SMA audit input');
 const counts={unchanged:0,added_valid:0,repaired_invalid:0,changed_valid:0,removed_valid:0,invalid:0,future_excluded:0};
 const examples={changed_valid:[],removed_valid:[],added_valid:[],repaired_invalid:[]};
 for(const code of new Set([...Object.keys(before),...Object.keys(after)])){
  const a=before[code]||{},b=after[code]||{};
  for(const key of new Set([...Object.keys(a),...Object.keys(b)])){
   if(!/^20\d{2}\/\d{2}\/\d{2}$/.test(key))continue;
   if(key.replaceAll('/','')>base){counts.future_excluded++;continue;}
   const x=a[key],y=b[key];let type;
   if(valid(x)&&valid(y))type=fields.every(k=>parsePriceNumber(x[k])===parsePriceNumber(y[k]))?'unchanged':'changed_valid';
   else if(valid(x))type='removed_valid';
   else if(valid(y))type=x?'repaired_invalid':'added_valid';
   else type='invalid';
   counts[type]++;
   if(examples[type]&&examples[type].length<20)examples[type].push({code,date:key});
  }
 }
 return {counts,examples,existing_valid_rows_preserved:counts.changed_valid===0&&counts.removed_valid===0,independent_source_verified:false,prediction_allowed:false};
}
module.exports={compareSma};
