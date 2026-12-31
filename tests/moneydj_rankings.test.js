'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const m=require('../scripts/crawl_moneydj_rankings'),twse=require('../scripts/build_twse_ranking'),cal=require('../config/twse_non_trading_days.json');
const date='20261231',time='2026-12-31T12:10:00.000Z';
function fixture(name,day='12/31'){
 const g=m.GROUPS.find(g=>g.names.includes(name)),n=Number(name.match(/(\d+)日/)?.[1]||1),prefix=n===1?'':n+'日';
 const cols=['名次','股票名稱','收盤價','漲跌','漲跌幅','成交量'];
 if(g.kind==='foreign')cols.push('持股比例','持有張數');
 if(['main','foreign'].includes(g.kind))cols.push(prefix+'買進張數',prefix+'賣出張數',prefix+'買賣超張數');
 if(g.kind==='volume')cols.push('昨日量','量'+(g.side===1?'增':'縮')+'額');
 if(g.kind==='value')cols.push('成交值(千元)','昨日值(千元)','增減值(千元)');
 const rows=Array.from({length:50},(_,i)=>{
  const code=String(1000+i),net=g.side*(1000-i*10),buy=2000+net,sell=2000;
  const cells=[String(i+1),code+'測試股','10.00','+ 0.10','+1.01%',String(g.kind==='volume'?buy:5000)];
  if(g.kind==='foreign')cells.push('1.0%','3000');
  if(g.kind==='volume')cells.push(String(sell),String(net));else cells.push(String(buy),String(sell),String(net));
  return {cells,href:"javascript:Link2Stk('AS"+code+"');"};
 });
 return {url:g.base,selected:name,date:'日期：'+day,headers:cols,rows};
}
function candidate(t=time){return {schema_version:1,source:'MoneyDJ',date,pages:m.NAMES.map(name=>({name,observed_at:t,raw:fixture(name)}))};}
test('exact 36 names match existing contract and 1800 ranked rows',()=>{
 assert.equal(m.NAMES.length,36);assert.deepEqual([...m.NAMES].sort(),[...twse.MAIN,...twse.OFFICIAL].sort());const r=m.build(candidate(),cal);assert.equal(Object.keys(r.outputs).length,36);
 for(const content of Object.values(r.outputs))assert.equal(content.trim().split('\n').length,51);
 assert.match(r.outputs[twse.filename(date,'上市外資買超1日排行')],/^Rank,Stock,Price,Change,ChangePercent,NetBuy\n/);
 assert.match(r.outputs[twse.filename(date,'上市主力賣超30日排行')],/^Rank,Stock,Price,Change,ChangePercent,Buy,Sell,NetSell\n/);
 assert.match(r.outputs[twse.filename(date,'上市值縮排行')],/^Rank,Stock,Price,Change,ChangePercent,Buy,Sell,NetBuy\n/);
});
test('source month/day anchored to latest known trading dates and cross year',()=>{
 assert.equal(m.resolveDate('日期：12/31',new Date('2027-01-01T02:00:00Z'),cal),'20261231');
 assert.throws(()=>m.resolveDate('日期：12/30',new Date(time),cal,date));
 assert.throws(()=>m.resolveDate('日期：12/01',new Date(time),cal));
 assert.throws(()=>m.resolveDate('日期：2025/12/31',new Date(time),cal));
});
test('mixed dates, missing ranking, duplicate page and invalid row are rejected',()=>{
 for(const mutate of [
  c=>{c.pages[1].raw.date='日期：12/30';},c=>c.pages.pop(),c=>{c.pages[1]=c.pages[0];},
  c=>{c.pages[1].raw.rows.pop();},c=>{c.pages[0].raw.selected='上櫃主力買超1日排行';},
  c=>{c.pages[0].raw.rows[1].href=c.pages[0].raw.rows[0].href;},
  c=>{c.pages[0].raw.rows[0].cells.at(-1);c.pages[0].raw.rows[0].cells[8]='-1000';},
  c=>{c.pages[0].raw.headers[8]='錯誤欄位';}
 ]){const c=candidate();mutate(c);assert.throws(()=>m.build(c,cal));}
});
test('display rounding tolerance and normalized hash',()=>{
 const a=candidate(),b=candidate('2026-12-31T13:10:00.000Z');
 b.pages[0].raw.rows[0].cells[2]=' １０.００ ';assert.equal(m.build(a,cal).content_sha256,m.build(b,cal).content_sha256);
 b.pages[0].raw.rows[0].cells[6]='3001';assert.notEqual(m.build(a,cal).content_sha256,m.build(b,cal).content_sha256);
});
test('preliminary never becomes evening merely by time; same content is promoted only by new complete observation',()=>{
 const a=candidate('2026-12-31T10:00:00.000Z'),b=candidate();assert.equal(m.build(a,cal).stage,'preliminary');assert.equal(m.build(b,cal).stage,'evening_verified');assert.equal(m.build(a,cal).content_sha256,m.build(b,cal).content_sha256);
});
test('publish complete, unchanged, update, stale, invalid and tampered receipt',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'moneydj-rank-'));
 try{
  fs.mkdirSync(path.join(root,'config'));fs.writeFileSync(path.join(root,'config/twse_non_trading_days.json'),JSON.stringify(cal));
  const a=candidate(),b=candidate('2026-12-31T13:10:00.000Z');assert.equal(m.publish(root,a).status,'WRITTEN');
  assert.equal(m.inspect(root,date).verified,36);assert.equal(m.publish(root,b).status,'UNCHANGED');
  b.pages[0].raw.rows[0].cells[6]='3001';assert.equal(m.publish(root,b).status,'WRITTEN');assert.equal(m.publish(root,a).status,'STALE');
  const receipt=path.join(root,m.receiptPath(date)),before=fs.readFileSync(receipt);const bad=candidate();bad.pages.pop();assert.throws(()=>m.publish(root,bad));assert.deepEqual(fs.readFileSync(receipt),before);
  fs.appendFileSync(path.join(root,'data_fubon',twse.filename(date,m.NAMES[0])),'tampered');assert.equal(m.inspect(root,date).stage,'invalid');assert.throws(()=>m.publish(root,b));
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});


test('independent receipts save earlier date when later pages roll over and merge only same-date rows',()=>{
 const independent=require('../scripts/moneydj_rankings_independent');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'moneydj-independent-'));
 try{
  fs.mkdirSync(path.join(root,'config'));fs.writeFileSync(path.join(root,'config/twse_non_trading_days.json'),JSON.stringify(cal));
  const older='20261230',first=m.NAMES[0],second=m.NAMES[1],third=m.NAMES[2];
  const p={name:first,observed_at:time,raw:fixture(first,'12/30')},p2={name:second,observed_at:time,raw:fixture(second,'12/31')};
  assert.equal(independent.publishDay(root,older,[p]).available,1);
  assert.equal(independent.publishDay(root,date,[p2]).available,1);
  assert.equal(m.inspect(root,older).verified,1);assert.equal(m.inspect(root,date).verified,1);
  assert.throws(()=>independent.publishDay(root,older,[p2]),/source date differs/);
  assert.equal(independent.publishDay(root,older,[p]).status,'UNCHANGED');
  const more={name:third,observed_at:time,raw:fixture(third,'12/30')};assert.equal(independent.publishDay(root,older,[more]).verified,2);
  assert.equal(fs.readFileSync(path.join(root,'data_fubon',twse.filename(older,first)),'utf8').trim().split('\n').length,51);
  assert.equal(fs.existsSync(path.join(root,'data_fubon',twse.filename(older,second))),false);
  fs.appendFileSync(path.join(root,'data_fubon',twse.filename(older,first)),'tamper');assert.equal(m.inspect(root,older).stage,'invalid');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('independent preliminary receipts require a new evening observation for every item',()=>{
 const independent=require('../scripts/moneydj_rankings_independent'),root=fs.mkdtempSync(path.join(os.tmpdir(),'moneydj-independent-'));
 try{
  fs.mkdirSync(path.join(root,'config'));fs.writeFileSync(path.join(root,'config/twse_non_trading_days.json'),JSON.stringify(cal));
  const a=candidate('2026-12-31T10:00:00.000Z'),b=candidate(time);
  assert.equal(independent.publishDay(root,date,a.pages).stage,'preliminary');
  assert.equal(independent.publishDay(root,date,b.pages.slice(0,16)).verified,16);
  assert.equal(independent.publishDay(root,date,b.pages.slice(16)).stage,'evening_verified');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
