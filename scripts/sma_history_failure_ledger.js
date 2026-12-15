'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {validRow}=require('./sma_incremental_plan');
const {writeJsonAtomic,compactToSlash}=require('./lib/range_backfill');
// Only actual attempted failures become failedList entries. Unattempted rows remain pending.
function reconcile({date,data,previous,attempted}){
 if(!Array.isArray(previous)||!Array.isArray(attempted))throw Error('Invalid failure ledger');
 const key=compactToSlash(date);
 const map=new Map();
 for(const item of [...previous,...attempted]){
  const code=String(item.stock||'');
  if(!/^\d+[A-Z]?$/.test(code))throw Error('Invalid failure stock');
  if(validRow(data[code]?.[key])){map.delete(code);continue;}
  const old=map.get(code);
  // Preserve existing evidence/classification unless explicitly resolved by a valid row.
  if(old){
   const classified = i => (i.retryStatus==='SUSPENDED_NO_RETRY' && i.suspension) || (['NOT_YET_LISTED','INSUFFICIENT_TRADING_HISTORY'].includes(i.retryStatus) && i.listing);
   if(!classified(old)&&classified(item))map.set(code,{...old,...item,stock:code});
   continue;
  }
  map.set(code,{...item,stock:code});
 }
 return [...map.values()].sort((a,b)=>a.stock.localeCompare(b.stock));
}
function apply(root,ledger){
 if(!ledger||typeof ledger!=='object'||Array.isArray(ledger))throw Error('Invalid history ledger');
 for(const [date,attempted] of Object.entries(ledger)){
  compactToSlash(date);
  if(!/^20\d{6}$/.test(date))throw Error('Invalid ledger date');
  const dir=path.join(root,'data_fubon'),file=path.join(dir,'fubon_'+date+'_sma.json'),failed=path.join(dir,'fubon_'+date+'_sma_failedList.json');
  const read=(f,fallback)=>fs.existsSync(f)?JSON.parse(fs.readFileSync(f,'utf8')):fallback;
  const previous=read(failed,[]),data=read(file,{});
  const next=reconcile({date,data,previous,attempted});
  if(next.length)writeJsonAtomic(failed,next);
  else if(fs.existsSync(failed))fs.unlinkSync(failed);
 }
}
if(require.main===module)apply(path.resolve(__dirname,'..'),JSON.parse(fs.readFileSync(process.argv[2],'utf8')));
module.exports={reconcile,apply};
