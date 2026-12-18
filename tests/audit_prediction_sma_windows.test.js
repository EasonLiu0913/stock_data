'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {audit,auditWindows}=require('../scripts/audit_prediction_sma_windows');
const {previousTradingDate}=require('../scripts/resolve_forecast_dates');
const base='2026-12-14';
const holidays=new Set(['2026-12-10']);
function history(){
 const map=new Map();let d=base;
 for(let i=0;i<60;i++){
  map.set(d,{close:100+i,sma5:102,sma20:109.5,sma60:129.5});
  d=previousTradingDate(d,holidays);
 }
 return map;
}
test('all windows include the base close and exclude future prices',()=>{
 const h=history();h.set('2026-12-15',{close:99999});
 const r=auditWindows(h,base,holidays);
 for(const n of [5,20,60]){assert.equal(r['SMA'+n].status,'MATCH');assert.equal(r['SMA'+n].window_end,base)}
 assert.equal(r.SMA5.computed,102);
 assert.equal(r.SMA20.computed,109.5);
 assert.equal(r.SMA60.computed,129.5);
 assert.equal(r.SMA5.window_start,'2026-12-07');
});
test('missing session is not replaced by older price',()=>{
 const h=history();h.delete('2026-12-11');
 const r=auditWindows(h,base,holidays);
 for(const n of [5,20,60]){assert.equal(r['SMA'+n].status,'INSUFFICIENT_SESSIONS');assert.equal(r['SMA'+n].computed,null)}
});
test('wrong reported average remains a mismatch',()=>{
 const h=history();h.get(base).sma20=110;
 assert.equal(auditWindows(h,base,holidays).SMA20.status,'MISMATCH');
});
test('rounding tolerance does not admit materially wrong prices',()=>{
 const h=history();h.get(base).sma5=102.01;
 assert.equal(auditWindows(h,base,holidays).SMA5.status,'MATCH');
 h.get(base).sma5=102.02;
 assert.equal(auditWindows(h,base,holidays).SMA5.status,'MISMATCH');
});
test('null and zero reported averages remain missing',()=>{
 const h=history();h.get(base).sma5=null;h.get(base).sma20=0;
 const r=auditWindows(h,base,holidays);
 assert.equal(r.SMA5.status,'MISSING_REPORTED');assert.equal(r.SMA20.status,'MISSING_REPORTED');
});
test('file selection excludes future files and invalid OHLC, retains latest valid duplicate',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'sma-audit-'));
 try{
  fs.mkdirSync(path.join(root,'data_fubon'));fs.mkdirSync(path.join(root,'data_history_sma'));
  fs.writeFileSync(path.join(root,'data_history_sma/non_trading_days.json'),JSON.stringify([...holidays]));
  const row=(close)=>({Price:close,Open:close,High:close,Low:close,Volume:100,SMA5:102,SMA20:109.5,SMA60:129.5});
  const rows=Object.fromEntries([...history()].map(([d,r])=>[d.replaceAll('-','/'),row(r.close)]));
  const write=(d,data)=>fs.writeFileSync(path.join(root,'data_fubon','fubon_'+d+'_sma.json'),JSON.stringify(data));
  // Deliberately poison the future base row in the older snapshot.
  rows['2026/12/14']=row(777);
  write('20261211',{'2330':rows});
  write('20261214',{'2330':{'2026/12/14':row(100),'2026/12/15':row(999)},'1101':{'2026/12/14':{...row(100),High:0}}});
  write('20261215',{'2330':{'2026/12/14':row(999)}});
  const result=audit(root,'20261214');
  assert.deepEqual(result.source_files,['fubon_20261211_sma.json','fubon_20261214_sma.json']);
  assert.equal(result.stock_count,1);
  // 12/14 inside the 12/11 snapshot and 12/15 inside the 12/14 snapshot are both future rows.
  assert.equal(result.future_rows_excluded,2);
  assert.equal(result.stocks['2330'].SMA60.status,'MATCH');
  assert.equal(result.prediction_allowed,false);assert.equal(result.independent_source_verified,false);
 }finally{fs.rmSync(root,{recursive:true,force:true})}
});
