'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {brokerQuality,validateForecastNormalized}=require('../scripts/prepare_and_verify_forecast_inputs');
const {normalizeBrokerSource}=require('../scripts/backfill_normalized_data');
const date='20261216',iso='2026-12-16';
function fixture(){
 const stocks=Object.fromEntries(Array.from({length:105},(_,i)=>[String(2000+i),{stockCode:String(2000+i),totals:{net:0},buyBrokers:[],sellBrokers:[]}]));
 stocks['1102']={stockCode:'1102',totals:{net:0},buyBrokers:[],sellBrokers:[]};
 const unavailableStocks=['1101','3231'].map(code=>({code,status:'unavailable',requestedDate:iso,pageDate:iso,reason:'該日沒有可列出的買賣超分點',attempts:5}));
 return {date:iso,complete:true,stockUniverse:{expectedStockCount:108},successfulStockCount:106,failedStockCount:0,failedStocks:[],unavailableStockCount:2,unavailableStocks,stocks};
}
function check(p){return brokerQuality(p,normalizeBrokerSource(p),date)}
test('documented missing references allow partial without invented records',()=>{
 const p=fixture(),stocks=normalizeBrokerSource(p),q=check(p);
 assert.equal(q.status,'PARTIAL');assert.deepEqual(q.missing_codes,['1101','3231']);assert.equal(q.missing_values_are_zero,false);assert.equal(stocks['1101'],undefined);
 assert.deepEqual(validateForecastNormalized('broker',{schemaVersion:4,date,stocks},date,q),[]);
});
test('only documented missing references are waived',()=>{
 const p=fixture(),stocks=normalizeBrokerSource(p),q=check(p);
 delete stocks['1102'];
 const errors=validateForecastNormalized('broker',{schemaVersion:4,date,stocks},date,q);
 assert.ok(errors.includes('reference stock missing: 1102'));
 assert.ok(validateForecastNormalized('broker',{schemaVersion:0,date,stocks},date,q).includes('schemaVersion must be 4'));
});
test('incorrect date, duplicate, unexplained missing and failed rows blocked',()=>{
 for(const mutate of [p=>p.date='2026-12-15',p=>p.unavailableStocks[0].pageDate='2026-12-15',p=>p.unavailableStocks[1].code='1101',p=>p.unavailableStocks[0].reason='timeout',p=>p.failedStockCount=1,p=>delete p.stocks['1102']]){
  const p=fixture();mutate(p);assert.throws(()=>check(p),/blocked/);
 }
});
test('low coverage blocks even when every missing row is documented',()=>{
 const p=fixture();
 for(let i=0;i<100;i++)p.unavailableStocks.push({...p.unavailableStocks[0],code:String(4000+i)});
 p.unavailableStockCount=p.unavailableStocks.length;p.stockUniverse.expectedStockCount=106+p.unavailableStockCount;
 assert.throws(()=>check(p),/blocked/);
});

test('documented midnight empty page remains missing rather than next-day trade',()=>{
 const p=fixture();p.unavailableStocks[0]={...p.unavailableStocks[0],code:'00625K',pageDate:'2026-12-17',reason:'該日期無分點資料',kind:'unavailable'};
 const q=check(p);assert.equal(q.status,'PARTIAL');assert.ok(q.missing_codes.includes('00625K'));assert.equal(q.missing_values_are_zero,false);assert.equal(q.unavailable_evidence.find(x=>x.code==='00625K').classification,'rolled_empty_page_unknown');assert.equal(normalizeBrokerSource(p)['00625K'],undefined);
});
test('midnight exception rejects wrong dates, references, insufficient attempts and undocumented reasons',()=>{
 for(const change of [x=>x.pageDate='2026-12-18',x=>x.code='2330',x=>x.attempts=4,x=>x.reason='timeout',x=>x.requestedDate='2026-12-15',x=>delete x.kind]){
  const p=fixture();const row={...p.unavailableStocks[0],code:'00625K',pageDate:'2026-12-17',reason:'該日期無分點資料',kind:'unavailable'};change(row);p.unavailableStocks[0]=row;assert.throws(()=>check(p),/blocked/);
 }
});

test('rolled empty page never confirms requested-day absence',()=>{
 const p=fixture();
 p.unavailableStocks[0]={code:'00625K',status:'unavailable',requestedDate:iso,pageDate:'2026-12-17',reason:'該日期無分點資料',kind:'unavailable',attempts:5};
 const q=check(p),row=q.unavailable_evidence.find(x=>x.code==='00625K');
 assert.equal(row.requested_day_empty_confirmed,false);
 assert.equal(row.usable_as_observed_trade_data,false);
 assert.deepEqual(q.unknown_missing_codes,['00625K']);
 assert.equal(normalizeBrokerSource(p)['00625K'],undefined);
});
test('same-day documented empty remains distinct from observed trades',()=>{
 const q=check(fixture()),row=q.unavailable_evidence[0];
 assert.equal(row.requested_day_empty_confirmed,true);
 assert.equal(row.usable_as_observed_trade_data,false);
 assert.deepEqual(q.unknown_missing_codes,[]);
});
