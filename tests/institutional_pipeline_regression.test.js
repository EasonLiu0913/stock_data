'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

const os=require('node:os');
const daily=require('../scripts/build_twse_institutional_daily');
const common=require('../scripts/lib/institutional_data_common');
const date='20261230',roc=common.toRocDate(date),codes=Array.from({length:1000},(_,i)=>String(1000+i));
function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'institutional-primary-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const put=(p,v)=>{const f=path.join(dir,p);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,typeof v==='string'?v:JSON.stringify(v));};
 put('config/twse_non_trading_days.json',{years:{2026:['20261225']}});
 put('data_twse/twse_industry.csv','code,name\n'+codes.map(c=>c+',測試').join('\n')+'\n0050,ETF\n1234A,other');
 const output='data_fubon/fubon_'+date+'_institutional.json',status='data_fubon/fubon_'+date+'_institutional_status.json',failure='data_fubon/fubon_'+date+'_institutional_failedList.json';
 const values=k=>({StockName:'測試',ForeignInvestors:{[k]:1},InvestmentTrust:{[k]:2},Dealers:{[k]:-1},DailyTotal:{[k]:2}});
 return {dir,put,output,status,failure,values};
}
test('crawler only skips accepted snapshots with complete target-date values and verified counts',t=>{
 const f=fixture(t),data=Object.fromEntries(codes.map(c=>[c,f.values(roc)])),status={date,status:'ready',valid_count:1000,universe_count:1000,completion_rate:100};
 f.put(f.output,data);f.put(f.status,status);
 assert.equal(daily.run(f.dir,date).reason,'existing_accepted_snapshot');
 delete data[codes[0]].DailyTotal[roc];f.put(f.output,data);
 assert.equal(daily.acceptedSnapshot(f.dir,date,status),false);
 assert.throws(()=>daily.run(f.dir,date),/ENOENT/);
 assert.deepEqual(JSON.parse(fs.readFileSync(path.join(f.dir,f.output))),data);
 assert.equal(daily.run(f.dir,'20261225').reason,'non_trading_day');
});
test('crawler and retry share the official daily builder and reconcile uses canonical eligible universe',t=>{
 const f=fixture(t),u=common.readEligibleStockUniverse(path.join(f.dir,'data_twse/twse_industry.csv'));
 assert.equal(u.size,1001);assert.equal(u.has('0050'),true); // 0050 is a four-digit code under the established eligibility rule.
 assert.equal(u.has('1234A'),false);
 for(const name of ['scripts/crawl_institutional_data.js','scripts/retry_institutional_failed.js']){
   const source=read(name);assert.match(source,/require\('.\/build_twse_institutional_daily'\)/);assert.doesNotMatch(source,/fubon-ebrokerdj|chromium\.launch/);
 }
 const reconcile=read('scripts/reconcile_institutional_data.js');assert.match(reconcile,/readEligibleStockUniverse/);assert.doesNotMatch(reconcile,/function readStockUniverse/);
});
test('missing exact target upstreams fail closed without replacing existing data or failed ledger',t=>{
 const f=fixture(t),data={1000:f.values(roc)};f.put(f.output,data);f.put(f.failure,[{stock:'1000',reason:'MISSING_TARGET_DATE'}]);
 assert.throws(()=>daily.run(f.dir,date),/ENOENT/);
 assert.deepEqual(JSON.parse(fs.readFileSync(path.join(f.dir,f.output))),data);
 assert.equal(fs.existsSync(path.join(f.dir,f.failure)),true);
});
test('retry drops stale failed items after accepted full target-date snapshot',t=>{
 const f=fixture(t);f.put(f.output,Object.fromEntries(codes.map(c=>[c,f.values(roc)])));f.put(f.status,{date,status:'ready',valid_count:1000,universe_count:1000,completion_rate:100});f.put(f.failure,[{stock:codes[0],reason:'MISSING_TARGET_DATE'}]);
 assert.equal(daily.run(f.dir,date).ready,true);assert.equal(fs.existsSync(path.join(f.dir,f.failure)),false);
});

test('official daily rebuild writes verified target rows, removes stale retry ledger, and detects source tampering',t=>{
 const f=fixture(t),prev='20261229',priorCodes=[...codes,'0050'],prevRoc=common.toRocDate(prev);
 const prior=Object.fromEntries(priorCodes.map(c=>[c,f.values(prevRoc)]));
 f.put('data_fubon/fubon_'+prev+'_institutional.json',prior);
 f.put('data_fubon/fubon_'+prev+'_institutional_status.json',{date:prev,status:'ready',valid_count:priorCodes.length});
 const t86='data_twse_institutional_investors/'+date+'_twse_institutional_investors.json';
 f.put(t86,{stat:'OK',date,fields:['證券代號','外陸資買賣超股數(不含外資自營商)','外資自營商買賣超股數','投信買賣超股數','自營商買賣超股數','自營商買賣超股數(自行買賣)','自營商買賣超股數(避險)','三大法人買賣超股數'],data:codes.map(c=>[c,1000,0,2000,-1000,-1000,0,2000])});
 f.put('data_twse_mi_index/'+date+'_twse_mi_index.json',{stat:'OK',date,tables:[{title:'每日收盤行情(全部)',fields:['證券代號','成交股數'],data:priorCodes.map(c=>[c,1000])}]});
 f.put(f.failure,[{stock:codes[0],reason:'MISSING_TARGET_DATE'}]);
 const result=daily.run(f.dir,date);
 assert.equal(result.universe,1001);assert.equal(result.direct,1000);assert.equal(result.omitted,1);
 assert.equal(fs.existsSync(path.join(f.dir,f.failure)),false);
 const receipt=daily.verifyDailyReceipt(f.dir,date);assert.deepEqual(receipt.omitted_no_institution_rows,['0050']);
 const out=JSON.parse(fs.readFileSync(path.join(f.dir,f.output)));assert.equal(out['0050'].DailyTotal[roc],0);assert.equal(out[codes[0]].DailyTotal[roc],2);
 fs.appendFileSync(path.join(f.dir,t86),' ');assert.throws(()=>daily.verifyDailyReceipt(f.dir,date),/source hash mismatch/);
});

test('reconcile directly guards non-trading days and exposes anomaly flags', () => {
  const source = read('scripts/reconcile_institutional_data.js');
  assert.match(source, /getTradingDayStatus\(targetDateStr\)/);
  assert.match(source, /UNIVERSE_TOO_SMALL/);
  assert.match(source, /SENTINEL_MISSING/);
  assert.match(source, /REFERENCE_VALID_DROP_GT_10_PERCENT/);
});

test('institutional workflows use explicit reusable Pages deploy and Actions summary', () => {
  for (const file of ['.github/workflows/crawl-institutional.yml', '.github/workflows/retry-institutional.yml']) {
    const source = read(file);
    assert.doesNotMatch(source, /workflow_run/);
    assert.match(source, /uses: \.\/\.github\/workflows\/deploy-pages\.yml/);
    assert.match(source, /write_institutional_actions_summary\.js/);
  }
});

test('foreign page keeps selected sort and filters historical rows to eligible stocks', () => {
  const source = read('public/foreign.html');
  assert.doesNotMatch(source, /pendingDefaultHeaderSortKey='day0'/);
  assert.match(source, /async function onDateChanged\(\)\{pendingDefaultHeaderSortKey=null/);
  assert.match(source, /async function onTypeChanged\(\).*pendingDefaultHeaderSortKey=null/);
  assert.match(source, /function isEligibleStockCode\(code\)\{return\/\^\\d\{4\}\$\/\.test/);
  assert.match(source, /const eligibleEntries=Object\.entries\(data\)\.filter\(\(\[code\]\)=>isEligibleStockCode\(code\)\)/);
});

