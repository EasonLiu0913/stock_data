'use strict';
// Compare durable repository bytes with the public index and public dated snapshot.
// An unavailable site is not proof of stale data: defer on transient HTTP/network errors.
const fs=require('node:fs');
const crypto=require('node:crypto');
const path=require('node:path');
const BASE='https://easonliu0913.github.io/stock_data/data_pocket/';
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
async function check({date,dir='data_pocket',fetcher=fetch}){
 if(!/^20\d{6}$/.test(date))throw Error('Invalid target date');
 const file='00981A_holdings_'+date+'.json';
 const bytes=fs.readFileSync(path.join(dir,file));
 const local=JSON.parse(bytes);
 if(local.etfId!=='00981A'||local.summary?.date!==date||!Array.isArray(local.holdings)||!local.holdings.length||local.summary.totalRows!==local.holdings.length||local.holdings.some(r=>r.date!==date))throw Error('Invalid durable snapshot '+date);
 const sha256=hash(bytes);
 const result=(status,reason)=>({status,reason,date,sha256});
 async function get(name){
  return fetcher(BASE+name,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(20000),headers:{'Cache-Control':'no-cache'}});
 }
 try{
  const response=await get('snapshot-index.json');
  if(response.status===404)return result('REPAIR','index_missing');
  if(!response.ok)return result('DEFER','index_http_'+response.status);
  let index;
  try{index=await response.json();}catch{return result('REPAIR','index_invalid_json');}
  if(index?.schemaVersion!==1||index.etfId!=='00981A'||index.mode!=='DERIVED_FROM_EXISTING_SNAPSHOTS'||!index.entries||typeof index.entries!=='object')return result('REPAIR','index_invalid');
  const entry=index.entries[date];
  if(!entry||entry.file!==file||entry.sha256!==sha256||entry.rows!==local.holdings.length||entry.source!==local.source||entry.fetchedAt!==local.fetchedAt)return result('REPAIR','index_target_mismatch');
  const snapshot=await get(file);
  if(snapshot.status===404)return result('REPAIR','snapshot_missing');
  if(!snapshot.ok)return result('DEFER','snapshot_http_'+snapshot.status);
  if(hash(Buffer.from(await snapshot.arrayBuffer()))!==sha256)return result('REPAIR','snapshot_hash_mismatch');
  return result('SYNCED','index_and_bytes_match');
 }catch(e){return result('DEFER','request_failed_'+(e.name||'Error'));}
}
if(require.main===module){
 check({date:process.argv[2]}).then(r=>{
  console.log('POCKET_PUBLICATION_CHECK',JSON.stringify(r));
  if(process.env.GITHUB_OUTPUT)fs.appendFileSync(process.env.GITHUB_OUTPUT,'status='+r.status+'\n');
 }).catch(e=>{console.error(e.message);process.exitCode=1;});
}
module.exports={check};
