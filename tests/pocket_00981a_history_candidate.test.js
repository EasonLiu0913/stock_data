'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {validate}=require('../scripts/validate_pocket_00981a_history_candidate');
const date='20261203';
function fixture(){
 return {schemaVersion:1,etfId:'00981A',dataDate:date,source:{name:'SYNTHETIC TEST ONLY',url:'https://example.invalid/fixture',retrievedAt:'2026-12-07T08:00:00Z',responseSha256:'a'.repeat(64),reuseStatus:'UNVERIFIED'},declaredEquityCount:2,equities:[{date,symbol:'2330',quantity:1234567,weightPercent:15},{date,symbol:'2454',quantity:765432,weightPercent:8}],futuresCoverage:'VERIFIED',futures:[{date,symbol:'202612TX',quantity:10,weightPercent:1}],otherAssets:{C_NTD:null,M_NTD:null,RDI_NTD:null,RP_NTD:null}};
}
test('partial candidate explicitly reports all four missing assets and disallows import',()=>{
 const c=fixture(),r=validate(c,date);
 assert.equal(r.coverage,'EQUITY_FUTURES_ONLY');assert.equal(r.missingAssets.length,4);assert.equal(r.productionImportAllowed,false);assert.equal(r.reuseEvidenceDeclared,false);
});
test('zero is distinct from missing; signed settlement values remain intact',()=>{
 const c=fixture();c.otherAssets={C_NTD:0,M_NTD:100,RDI_NTD:-101,RP_NTD:1000};
 const r=validate(c,date);assert.equal(r.coverage,'REQUIRED_ASSET_FIELDS_PRESENT');assert.deepEqual(r.missingAssets,[]);assert.equal(r.productionImportAllowed,false);
});
test('declared authorization never enables production import',()=>{
 const c=fixture();c.source.reuseStatus='AUTHORIZED';c.source.authorizationEvidence='SYNTHETIC fixture, not actual permission';
 c.otherAssets={C_NTD:10,M_NTD:20,RDI_NTD:-30,RP_NTD:40};
 const r=validate(c,date);assert.equal(r.reuseEvidenceDeclared,true);assert.equal(r.productionImportAllowed,false);
});
const invalid=[
 ['wrong snapshot date',c=>c.dataDate='20261204'],
 ['wrong equity date',c=>c.equities[0].date='20261204'],
 ['wrong futures date',c=>c.futures[0].date='20261204'],
 ['duplicate equity',c=>c.equities[1].symbol=c.equities[0].symbol],
 ['duplicate futures',c=>c.futures.push({...c.futures[0]})],
 ['fractional shares',c=>c.equities[0].quantity=1.5],
 ['unsafe integer shares',c=>c.equities[0].quantity=Number.MAX_SAFE_INTEGER+1],
 ['negative equity weight',c=>c.equities[0].weightPercent=-1],
 ['invalid aggregate equity weight',c=>{c.equities[0].weightPercent=99;c.equities[1].weightPercent=99}],
 ['incorrect declared count',c=>c.declaredEquityCount=50],
 ['missing asset key',c=>delete c.otherAssets.C_NTD],
 ['fractional asset amount',c=>c.otherAssets.RP_NTD=1.2],
 ['string asset amount',c=>c.otherAssets.C_NTD='0'],
 ['unverified futures coverage',c=>c.futuresCoverage='UNVERIFIED'],
 ['invalid futures month',c=>c.futures[0].symbol='202613TX'],
 ['missing authorization evidence',c=>c.source.reuseStatus='AUTHORIZED'],
 ['invalid source digest',c=>c.source.responseSha256='not-a-hash'],
 ['invalid retrieval time',c=>c.source.retrievedAt='unknown'],
 ['insecure source URL',c=>c.source.url='http://example.invalid'],
];
for(const [name,mutate] of invalid)test('reject '+name,()=>{const c=fixture();mutate(c);assert.throws(()=>validate(c,date));});
for(const closed of ['20260710','20261023','20261205'])test('reject closed date '+closed,()=>{
 const c=fixture();c.dataDate=closed;for(const r of [...c.equities,...c.futures])r.date=closed;assert.throws(()=>validate(c,closed),/Trading date required/);
});
