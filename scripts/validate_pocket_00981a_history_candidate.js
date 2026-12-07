'use strict';
// Standalone candidate contract. Never writes Pocket archives or authorizes redistribution.
const assert=require('node:assert/strict');
const {parseDate,getTradingDayStatus}=require('./lib/twse_trading_day');
const ASSETS=['C_NTD','M_NTD','RDI_NTD','RP_NTD'];
function validate(candidate,expectedDate){
 assert.equal(candidate.schemaVersion,1);
 assert.equal(candidate.etfId,'00981A');
 assert.equal(candidate.dataDate,parseDate(expectedDate).value);
 const status=getTradingDayStatus(expectedDate);
 assert.ok(status.calendarCovered&&status.isTradingDay,'Trading date required');
 assert.ok(typeof candidate.source?.name==='string'&&candidate.source.name.trim(),'Source required');
 const url=new URL(candidate.source.url);assert.equal(url.protocol,'https:');
 assert.ok(typeof candidate.source.retrievedAt==='string'&&Number.isFinite(Date.parse(candidate.source.retrievedAt)),'Retrieval time required');
 assert.match(candidate.source.responseSha256,/^[a-f0-9]{64}$/);
 assert.ok(['UNVERIFIED','AUTHORIZED'].includes(candidate.source.reuseStatus));
 if(candidate.source.reuseStatus==='AUTHORIZED')assert.ok(typeof candidate.source.authorizationEvidence==='string'&&candidate.source.authorizationEvidence.trim(),'Authorization evidence required');
 assert.ok(Array.isArray(candidate.equities)&&candidate.equities.length>0);
 assert.equal(candidate.declaredEquityCount,candidate.equities.length);
 const seen=new Set();
 const validWeight=w=>Number.isFinite(w)&&w>=0&&w<=100;
 for(const row of candidate.equities){
  assert.equal(row.date,expectedDate);assert.match(row.symbol,/^\d{4,6}[A-Z]?$/);
  assert.ok(!seen.has(row.symbol),'Duplicate equity');seen.add(row.symbol);
  assert.ok(Number.isSafeInteger(row.quantity)&&row.quantity>0,'Exact positive share count required');
  assert.ok(validWeight(row.weightPercent),'Invalid equity weight');
 }
 const total=candidate.equities.reduce((s,r)=>s+r.weightPercent,0);
 assert.ok(total>0&&total<=100,'Invalid aggregate equity weight');
 assert.ok(Array.isArray(candidate.futures),'Explicit futures array required');
 assert.equal(candidate.futuresCoverage,'VERIFIED');
 for(const row of candidate.futures){
  assert.equal(row.date,expectedDate);assert.match(row.symbol,/^20\d{2}(0[1-9]|1[0-2])TX$/);
  assert.ok(!seen.has(row.symbol),'Duplicate futures');seen.add(row.symbol);
  assert.ok(Number.isSafeInteger(row.quantity)&&row.quantity!==0);
  assert.ok(Number.isFinite(row.weightPercent)&&Math.abs(row.weightPercent)<=100);
 }
 assert.ok(candidate.otherAssets&&typeof candidate.otherAssets==='object'&&!Array.isArray(candidate.otherAssets));
 assert.deepEqual(Object.keys(candidate.otherAssets).sort(),[...ASSETS].sort());
 for(const code of ASSETS){const v=candidate.otherAssets[code];assert.ok(v===null||Number.isSafeInteger(v),'Asset amounts must be exact integer NTD or null');}
 const missingAssets=ASSETS.filter(code=>candidate.otherAssets[code]===null);
 return {dataDate:expectedDate,equityCount:candidate.equities.length,futuresCount:candidate.futures.length,missingAssets,coverage:missingAssets.length?'EQUITY_FUTURES_ONLY':'REQUIRED_ASSET_FIELDS_PRESENT',reuseEvidenceDeclared:candidate.source.reuseStatus==='AUTHORIZED',productionImportAllowed:false};
}
if(require.main===module){const fs=require('node:fs');const [file,date]=process.argv.slice(2);console.log(JSON.stringify(validate(JSON.parse(fs.readFileSync(file,'utf8')),date),null,2));}
module.exports={validate};
