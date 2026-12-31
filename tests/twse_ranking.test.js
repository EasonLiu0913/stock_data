'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const m=require('../scripts/build_twse_ranking');
const calendar=require('../config/twse_non_trading_days.json');
test('calendar windows honor exchange holidays, exact date, cross-year',()=>{
 const d=m.daysFor('20261230',calendar);assert.equal(d.length,30);assert.equal(d.at(-1),'20261230');assert.equal(d.at(-2),'20261229');assert(!d.includes('20261225'));assert.throws(()=>m.daysFor('20261225',calendar));
 assert.equal(m.daysFor('20270104',calendar).at(-2),'20261231');
});
test('rounding uses raw signed shares, value truncates toward zero',()=>{assert.equal(m.half(1500),2);assert.equal(m.half(-1500),-2);assert.equal(m.half(1499),1);assert.equal(m.trunc(-1999),-1);});
test('source must be same date, expected field and full universe',()=>{
 assert.throws(()=>m.normalize('T86','20261231',{date:'20261230',stat:'OK'}),/wrong date/);
 assert.throws(()=>m.normalize('T86','20261231',{date:'20261231',stat:'OK',fields:['證券代號'],data:[]}),/schema/);
});
function sample(){
 const dates=m.daysFor('20261230',calendar), today={},previous={},t86=Object.fromEntries(dates.map(d=>[d,{}]));
 for(let k=0;k<1200;k++){
  const c=String(1000+k);const vol=1000000+k*1234;today[c]=['test '+c,vol,vol*20,'20.20','+','0.20'];previous[c]=['test '+c,1000000+(1199-k)*1234,20000000+(1199-k)*24680,'20.00','','0.00'];
  for(const d of dates)t86[d][c]=(k-600)*1234;
 }
 return {dates,today,previous,t86};
}
test('20 full CSVs, 50 rows, raw tie ordering and original signed schemas',()=>{
 const {dates,today,previous,t86}=sample(),r=m.build('20261230',dates,t86,today,previous);
 assert.equal(Object.keys(r).length,20);for(const v of Object.values(r))assert.equal(v.trim().split('\n').length,51);
 assert.match(r[m.filename('20261230','上市外資賣超1日排行')],/^Rank,Stock,Price,Change,ChangePercent,NetSell\n1,1000 /);assert.match(r[m.filename('20261230','上市量增排行')],/^Rank,Stock,Price,Change,ChangePercent,Buy,Sell,NetBuy\n1,2199 /);
 assert.throws(()=>m.build('20261230',dates.slice(1),t86,today,previous),/30 trading-day/);
 t86['20261230']={};assert.throws(()=>m.build('20261230',dates,t86,today,previous),/universe mismatch/);
});
test('early execution never requests data or claims final',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'ranktest-'));try{fs.mkdirSync(path.join(root,'config'));fs.writeFileSync(path.join(root,'config/twse_non_trading_days.json'),JSON.stringify(calendar));
 const result=await m.collect(root,'20261230',{now:new Date('2026-12-30T09:00:00Z'),fetcher:()=>{throw Error('should not fetch')}});
 assert.equal(result.status,'WAITING_DATA');assert.equal(result.official,0);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('preliminary never skips evening version, revised source changes rankings, tampered output fails and main remains pending',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'rank-e2e-'));try{
 fs.mkdirSync(path.join(root,'config'));fs.writeFileSync(path.join(root,'config/twse_non_trading_days.json'),JSON.stringify(calendar));
 const date='20261230',v=sample();let calls=0,rev=false;
 const fetcher=async url=>{calls++;const u=new URL(url),d=u.searchParams.get('date');
  const kind=u.pathname.includes('T86')?'T86':'MI_INDEX';
  const obj=kind==='T86'?{date:d,stat:'OK',fields:['證券代號','外陸資買賣超股數(不含外資自營商)'],data:Object.entries(v.t86[d]).map(([c,n])=>[c,rev&&d===date&&c==='1000'?999999999:n])}:{date:d,stat:'OK',tables:[{fields:['證券代號','證券名稱','成交股數','成交金額','收盤價','漲跌(+/-)','漲跌價差'],data:Object.entries(d===date?v.today:v.previous).map(([c,a])=>[c,...a])}]};
  return new Response(JSON.stringify(obj),{status:200});};
 const early=new Date('2026-12-30T10:05:00Z'),late=new Date('2026-12-30T12:05:00Z');
 const first=await m.collect(root,date,{now:early,clock:()=>early,fetcher,delay:0});assert.equal(first.stage,'preliminary');assert.equal(first.official,20);assert.equal(first.main,0);
 const file=path.join(root,'data_fubon',m.filename(date,'上市外資買超1日排行'));const earlyCsv=fs.readFileSync(file,'utf8');
 rev=true; const final=await m.collect(root,date,{now:late,clock:()=>late,fetcher,delay:0});assert.equal(final.stage,'evening_verified');assert.equal(final.official,20);assert.equal(final.main,0);assert.notEqual(fs.readFileSync(file,'utf8'),earlyCsv);
 const oldCalls=calls;assert.equal((await m.collect(root,date,{now:late,clock:()=>late,fetcher,delay:0})).status,'ALREADY_VERIFIED');assert.equal(calls,oldCalls);
 const monitor=require('../scripts/build_daily_data_monitor'); const row=()=>monitor.buildReport({root,date,rowIds:['P0-08'],now:late}).rows[0];assert.equal(row().status,'PARTIAL');assert.equal(row().valid_count,20);assert.equal(row().expected_count,36);
 fs.appendFileSync(file,'tampered');const archivedReceipt=JSON.parse(fs.readFileSync(path.join(root,m.receiptPath(date))));assert.equal(Object.keys(m.rebuildReceiptOutputs(root,date,archivedReceipt)).length,20);assert.equal(m.inspect(root,date).stage,'invalid');assert.equal(row().status,'FAILED');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
