'use strict';
// Derived read-only index: actual snapshot dates, never legacy execution dates.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {getTradingDayStatus}=require('./lib/twse_trading_day');
function build(dir){
 const read=n=>JSON.parse(fs.readFileSync(path.join(dir,n),'utf8'));
 const names=fs.readdirSync(dir).sort();
 const index=read('files.json');
 const holdings=names.filter(n=>/^00981A_holdings_\d{8}\.json$/.test(n));
 const markers=names.filter(n=>/^00981A_update_\d{8}\.json$/.test(n));
 if(JSON.stringify([...index.holdings].sort())!==JSON.stringify(holdings))throw Error('Holdings index mismatch');
 const refs=new Map();
 for(const file of markers){
  const m=read(file),date=m.holdings?.dataDate;
  if(m.holdings?.file!=='00981A_holdings_'+date+'.json')continue;
  if(!refs.has(date))refs.set(date,[]);
  refs.get(date).push({file,updatedAt:m.updatedAt??null,rows:m.holdings.rows});
 }
 const entries={};
 for(const file of holdings){
  const date=file.match(/\d{8}/)[0],raw=fs.readFileSync(path.join(dir,file)),h=JSON.parse(raw);
  const status=getTradingDayStatus(date);
  if(!status.calendarCovered||!status.isTradingDay)throw Error('Unexpected snapshot date '+date);
  if(h.etfId!=='00981A'||h.summary?.date!==date||!Array.isArray(h.holdings)||!h.holdings.length||h.summary.totalRows!==h.holdings.length||h.holdings.some(r=>r.date!==date))throw Error('Invalid snapshot '+date);
  if(typeof h.fetchedAt!=='string'||!Number.isFinite(Date.parse(h.fetchedAt)))throw Error('Invalid fetch time '+date);
  const linked=(refs.get(date)||[]).filter(m=>m.rows===h.holdings.length);
  entries[date]={file,source:h.source,fetchedAt:h.fetchedAt,rows:h.holdings.length,sha256:crypto.createHash('sha256').update(raw).digest('hex'),legacyMarkers:linked,provenance:linked.length?'SNAPSHOT_WITH_LEGACY_REFERENCE':'SNAPSHOT_ONLY'};
 }
 const dates=Object.keys(entries),latest=read('00981A_holdings_latest.json');
 if(latest.summary?.date!==dates.at(-1))throw Error('Latest date mismatch');
 const latestDated=read(entries[dates.at(-1)].file);
 if(JSON.stringify(latest.holdings)!==JSON.stringify(latestDated.holdings))throw Error('Latest holdings mismatch');
 return {schemaVersion:1,etfId:'00981A',mode:'DERIVED_FROM_EXISTING_SNAPSHOTS',start:dates[0],end:dates.at(-1),count:dates.length,entries};
}
if(require.main===module)console.log(JSON.stringify(build(path.resolve(__dirname,'../data_pocket')),null,2));
module.exports={build};
