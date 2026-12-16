'use strict';
const {validRow}=require('./sma_incremental_plan');
const fields={price:'Price',open:'Open',high:'High',low:'Low',volume:'Volume',sma5:'SMA5',sma20:'SMA20',sma60:'SMA60',sma120:'SMA120',sma240:'SMA240'};
const numeric=v=>v!=null&&/^\d+(?:\.\d+)?$/.test(String(v));
const validPoint=p=>!!p&&validRow(Object.fromEntries(Object.entries(fields).map(([k,v])=>[v,p[k]])));
function reconcileHistory(prior,daily){
 const old=prior||{};
 if(!validRow(daily))return {status:validPoint(old)?'KEEP':'CRAWL'};
 const point={...old};
 for(const [key,source] of Object.entries(fields)){
  const value=daily[source];
  if(!numeric(value))continue;
  if(numeric(old[key])){
   if(Math.abs(Number(old[key])-Number(value))>(key==='volume'?0:0.011))return {status:'CONFLICT',field:key};
  }else point[key]=Number(value);
 }
 if(validPoint(old))return {status:'KEEP'};
 return validPoint(point)?{status:'RESTORE',point}:{status:'CRAWL'};
}
module.exports={reconcileHistory};
