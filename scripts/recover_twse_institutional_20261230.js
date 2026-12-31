#!/usr/bin/env node
'use strict';
// One-time 2026-12-30 compatibility recovery: verified TWSE T86, not a Fubon crawl.
// Preserve historical Fubon observations; never infer absent rows outside proven universe.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const ROOT=path.resolve(__dirname,'..'), DATE='20261230', BASE='20261229';
const FIELDS=['ForeignInvestors','InvestmentTrust','Dealers','DailyTotal'];
const REFERENCE_DAYS=['20261223','20261224','20261228','20261229'];
const roc=d=>`${+d.slice(0,4)-1911}/${d.slice(4,6)}/${d.slice(6)}`;
const assert=(test,msg)=>{if(!test)throw Error(msg)};
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const prevPath='data_fubon/fubon_20261229_institutional.json';
const statusPath='data_fubon/fubon_20261230_institutional_status.json';
const outPath='data_fubon/fubon_20261230_institutional.json';
const receiptPath='data_fubon/.twse-institutional-receipts/20261230.json';
const failurePath='data_fubon/fubon_20261230_institutional_failedList.json';
const t86=d=>`data_twse_institutional_investors/${d}_twse_institutional_investors.json`;
const mi='data_twse_mi_index/20261230_twse_mi_index.json';
const announcement={code:'6674',suspension_from:'20261223',delisting_date:'20261231',authority:'TWSE',document:'1151804703',url:'https://www.twse.com.tw/zh/announcement/announcement/detail.html?CE1581EEEC6D11F19A80005056BE3760='};
function read(root,p,refs){const b=fs.readFileSync(path.join(root,p));refs[p]=hash(b);return JSON.parse(b)}
function number(v){const s=String(v??'').replaceAll(',','').trim();assert(/^-?\d+$/.test(s)&&Number.isSafeInteger(+s),'Invalid T86 integer');return +s}
function half(x){return Math.sign(x)*Math.floor(Math.abs(x)/1000+0.5)||0}
function normalize(o,d){
 assert(o?.stat==='OK'&&o.date===d&&Array.isArray(o.data),'T86_DATE_OR_SCHEMA');
 const fields=['證券代號','外陸資買賣超股數(不含外資自營商)','外資自營商買賣超股數','投信買賣超股數','自營商買賣超股數','自營商買賣超股數(自行買賣)','自營商買賣超股數(避險)','三大法人買賣超股數'];const idx=fields.map(f=>o.fields.indexOf(f));
 assert(idx.every(i=>i>=0),'T86_FIELDS');
 let map=new Map();for(const row of o.data){let c=String(row[idx[0]]).trim();if(!/^\d{4}$/.test(c))continue;assert(!map.has(c),'Duplicate T86 code '+c);
 const [foreign,fd,trust,dealer,own,hedge,total]=idx.slice(1).map(i=>number(row[i]));
 assert(dealer===own+hedge&&total===foreign+fd+trust+dealer,'T86 arithmetic mismatch '+c);
 const f=half(foreign),t=half(trust),a=half(dealer);
 map.set(c,[f,t,a,f+t+a]);}
 assert(map.size>=1000,'T86 coverage unexpectedly small');return map;
}
function build(root){
 const refs={},prev=read(root,prevPath,refs),old=read(root,'data_fubon/fubon_20261229_institutional_status.json',refs);
 const codes=Object.keys(prev).sort();assert(old.date===BASE&&old.status==='ready'&&old.valid_count===codes.length&&codes.length===1104,'Prior target universe not proven');
 const comparisons=[];
 for(const date of REFERENCE_DAYS){const map=normalize(read(root,t86(date),refs),date);let direct=0,omitted=0;
  for(const c of codes){let observed=FIELDS.map(k=>prev[c][k][roc(date)]);let expected=map.get(c)||[0,0,0,0];assert(observed.every((n,i)=>Number.isSafeInteger(n)&&n===expected[i]),'Historical calibration mismatch '+date+' '+c);map.has(c)?direct++:omitted++}
  comparisons.push({date,codes:codes.length,direct_rows:direct,omitted_zero_matches:omitted,matched_fields:codes.length*FIELDS.length});
 }
 const map=normalize(read(root,t86(DATE),refs),DATE);const miObj=read(root,mi,refs);
 assert(miObj.stat==='OK'&&miObj.date===DATE,'MI_INDEX wrong target date');
 const table=miObj.tables.find(t=>t.fields.includes('證券代號')&&t.fields.includes('成交股數'));
 const codeIdx=table.fields.indexOf('證券代號');const miCodes=new Set(table.data.map(r=>String(r[codeIdx]).trim()));
 const data={},zeroCodes=[],suspendedCodes=[],sourceRows=[];
 for(const c of codes){const orig=prev[c];let values=map.get(c);if(values) {assert(miCodes.has(c),'T86 without market record '+c);sourceRows.push(c)}
 else if(miCodes.has(c)){values=[0,0,0,0];zeroCodes.push(c)}
 else if(c===announcement.code&&DATE>=announcement.suspension_from&&DATE<announcement.delisting_date){values=[0,0,0,0];suspendedCodes.push(c)}
 else throw Error('Missing both T86 and MI_INDEX, no suspension evidence '+c);
 let out={StockName:orig.StockName};for(let i=0;i<FIELDS.length;i++){let k=FIELDS[i];assert(!Object.hasOwn(orig[k],roc(DATE)),'Prior snapshot already contains target');let history=Object.entries(orig[k]).sort((a,b)=>b[0].localeCompare(a[0])).slice(0,20);assert(history.length>0&&history[0][0]===roc(BASE)&&history.every(([d,n])=>d<=roc(BASE)&&Number.isSafeInteger(n)),'Historical window incomplete '+c+' '+k);out[k]=Object.fromEntries([[roc(DATE),values[i]],...history])}data[c]=out;
 }
 const serialized=JSON.stringify(data,null,2)+'\n';
 const receipt={schema_version:1,date:DATE,source:'TWSE_T86_MI_INDEX_COMPATIBILITY_RECOVERY',history_source:'20261229 validated existing Fubon snapshot, 20 prior dates',rounding:'Round each institution net shares to nearest thousand, ties away from zero; sum displayed components for DailyTotal',references:refs,source_urls:{T86:'https://www.twse.com.tw/rwd/zh/fund/T86?date=20261230&selectType=ALL&response=json',MI_INDEX:'https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?date=20261230&type=ALL&response=json'},calibration:comparisons,universe_count:codes.length,direct_count:sourceRows.length,omitted_no_institution_rows:zeroCodes,suspended_no_trade_codes:suspendedCodes,suspension_evidence:announcement,output_sha256:hash(serialized)};
 return {data,serialized,receipt};
}
function verify(root){const v=build(root),a=JSON.parse(fs.readFileSync(path.join(root,receiptPath))),b=fs.readFileSync(path.join(root,outPath));assert(a.source===v.receipt.source&&a.date===DATE&&JSON.stringify(a.references)===JSON.stringify(v.receipt.references)&&JSON.stringify(a.calibration)===JSON.stringify(v.receipt.calibration)&&JSON.stringify(a.omitted_no_institution_rows)===JSON.stringify(v.receipt.omitted_no_institution_rows)&&JSON.stringify(a.suspended_no_trade_codes)===JSON.stringify(v.receipt.suspended_no_trade_codes)&&a.output_sha256===v.receipt.output_sha256&&hash(b)===a.output_sha256,'Institutional fallback receipt invalid');return a;}
function save(root){const v=build(root);const out=path.join(root,outPath);const s=path.join(root,statusPath);const original=JSON.parse(fs.readFileSync(s));assert(original.date===DATE&&original.universe_count===1104,'Target-date universe mismatch');if(fs.existsSync(out)){if(fs.existsSync(path.join(root,receiptPath))){return verify(root)}throw Error('Refusing to overwrite existing data without fallback provenance');}
 assert(original.status==='provider_not_ready'&&original.valid_count===0,'Target status changed; inspect first');
 const sentinels=Object.fromEntries(['1101','2330','2317','2882'].map(c=>[c,{name:v.data[c].StockName,in_universe:true,available:true}]));
 const n=v.receipt.universe_count;
 const status={...original,status:'ready',source:v.receipt.source,source_receipt:receiptPath,universe_count:n,valid_count:n,missing_count:0,completion_rate:100,reason_counts:{},recoverable_missing_count:0,anomaly_flags:[],sentinels,reference:{date:BASE,valid_count:n,universe_count:n,difference:0,coverage_percent:100},quality_flags:{sentinels_ok:true,reference_reached:true,universe_minimum_ok:true,universe_reference_ok:true,reference_coverage_ok:true},diagnostics:{...original.diagnostics,universe_drop_ratio:0,valid_drop_ratio:0},fallback_recovered_at:new Date().toISOString()};
 fs.mkdirSync(path.dirname(path.join(root,receiptPath)),{recursive:true});fs.writeFileSync(out,v.serialized);fs.writeFileSync(path.join(root,receiptPath),JSON.stringify({...v.receipt,recovered_at:status.fallback_recovered_at,run_id:process.env.GITHUB_RUN_ID||null},null,2)+'\n');fs.writeFileSync(s,JSON.stringify(status,null,2)+'\n');if(fs.existsSync(path.join(root,failurePath)))fs.unlinkSync(path.join(root,failurePath));return verify(root);
}
if(require.main===module){let a=process.argv.includes('--verify')?verify(ROOT):save(ROOT);console.log(JSON.stringify({source:a.source,date:a.date,universe:a.universe_count,direct:a.direct_count,zero_omitted:a.omitted_no_institution_rows.length,suspended:a.suspended_no_trade_codes,calibration:a.calibration,output_sha256:a.output_sha256},null,2))}
module.exports={build,normalize,half,verify,save,receiptPath};
