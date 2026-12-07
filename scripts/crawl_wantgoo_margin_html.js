#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {normalizeDateInput,taipeiDateCompact}=require('./crawl_wantgoo_margin_observation');
const SCOPES = Object.freeze({
  include_etf: {url:'https://www.wantgoo.com/stock/margin-trading/market-price/taiex',heading:'資券進出行情'},
  exclude_etf: {url:'https://www.wantgoo.com/stock/margin-trading/exclude-etf/taiex',heading:'扣除ETF資券進出行情'}
});
function number(text, percent=false) {
  const s=String(text).trim().replace(/,/g,'').replace(/％/g,'%');
  if(percent && !s.endsWith('%')) throw Error('Missing percent unit');
  const value=percent?s.slice(0,-1):s;
  if(!/^[+-]?\d+(?:\.\d+)?$/.test(value)||!Number.isFinite(Number(value))) throw Error('Invalid numeric cell');
  return Number(value);
}
function parseTable(snapshot,scope) {
  const expected=SCOPES[scope];
  if(!expected||snapshot.url!==expected.url||snapshot.heading.replace(/\s/g,'')!==expected.heading) throw Error('Scope mismatch');
  const anchor=normalizeDateInput(snapshot.anchor);
  if(!anchor) throw Error('Missing full page date');
  const h=snapshot.headers.map(x=>x.replace(/\s/g,'')).join('|');
  if(!h.includes('日期')||!h.includes('融資')||!h.includes('融券')||!h.includes('券資比')||!h.includes('維持率')||!h.includes('收盤價')||!h.includes('成交量')) throw Error('Unexpected table headers');
  let previous=anchor;
  const result=new Map();
  for(const row of snapshot.rows){
    if(row.length!==10) throw Error('Unexpected row width');
    const match=/^(\d{1,2})\/(\d{1,2})$/.exec(row[0].trim());
    if(!match) throw Error('Invalid row date');
    const mmdd=match[1].padStart(2,'0')+match[2].padStart(2,'0');
    let year=Number(previous.slice(0,4));
    if(mmdd>previous.slice(4))year--;
    const date=normalizeDateInput(String(year)+mmdd);
    const days=(Date.parse(date.slice(0,4)+'-'+date.slice(4,6)+'-'+date.slice(6))-Date.parse(anchor.slice(0,4)+'-'+anchor.slice(4,6)+'-'+anchor.slice(6)))/86400000;
    if((result.size===0&&date!==anchor)||date>previous||days< -370||result.has(date))throw Error('Invalid chronological order');
    const metrics={financingBalance100M:number(row[1]),financingChange100M:number(row[2]),marginMaintenanceRatePercent:number(row[3],true),shortBalanceLots:number(row[4]),shortChangeLots:number(row[5]),shortFinancingRatioPercent:number(row[6]),financingBalanceLots:null,financingChangeLots:null};
    if(metrics.financingBalance100M<0||metrics.marginMaintenanceRatePercent<0||metrics.shortBalanceLots<0||!Number.isSafeInteger(metrics.shortBalanceLots)||!Number.isSafeInteger(metrics.shortChangeLots)||metrics.shortFinancingRatioPercent<0)throw Error('Invalid balance or ratio');
    result.set(date,{url:expected.url,displayed_row:row,metrics});
    previous=date;
  }
  if(!result.size)throw Error('Empty history');
  return result;
}
async function capture(browser,scope){
  const page=await browser.newPage({locale:'zh-TW',timezoneId:'Asia/Taipei'});
  try{
    const response=await page.goto(SCOPES[scope].url,{waitUntil:'domcontentloaded',timeout:30000});
    if(!response||!response.ok())throw Error('HTTP '+response?.status()+'; stop collection');
    const html=await page.content();
    const snapshot=await page.evaluate(()=>{
      const heading=[...document.querySelectorAll('h1')].map(e=>e.innerText.trim()).find(s=>/資券進出行情/.test(s));
      const tables=[...document.querySelectorAll('table')].map(t=>({headers:[...t.querySelectorAll('th')].map(e=>e.innerText.trim()),rows:[...t.querySelectorAll('tr')].map(tr=>[...tr.querySelectorAll(':scope > td')].map(e=>e.innerText.trim())).filter(r=>r.length)})).filter(t=>t.headers.join('').includes('維持率')&&t.headers.join('').includes('券資比')&&t.rows.length);
      const dates=[...new Set(document.body.innerText.match(/\b20\d{2}\/\d{2}\/\d{2}\b/g)||[])];
      if(tables.length!==1||dates.length!==1)throw Error('Ambiguous page table or anchor date');
      return {heading,anchor:dates[0],...tables[0]};
    });
    return {snapshot:{...snapshot,url:page.url()},html};
  } finally {await page.close();}
}
async function main(){
  const args=process.argv.slice(2);
  const arg=k=>args[args.indexOf(k)+1];
  const start=normalizeDateInput(args.includes('--date')?arg('--date'):arg('--start-date'));
  const end=normalizeDateInput(args.includes('--date')?arg('--date'):arg('--end-date'));
  if(!start||!end||start>end||end>=taipeiDateCompact())throw Error('Explicit closed-date range required');
  const {chromium}=require('playwright');
  const browser=await chromium.launch();
  const captured={};
  try{for(const scope of Object.keys(SCOPES))captured[scope]=await capture(browser,scope);}finally{await browser.close();}
  const maps=Object.fromEntries(Object.entries(captured).map(([scope,v])=>[scope,parseTable(v.snapshot,scope)]));
  const dates=[...maps.include_etf.keys()].filter(d=>d>=start&&d<=end&&maps.exclude_etf.has(d));
  if(!dates.length||(start===end&&!dates.includes(start)))throw Error('Requested date not available in both scopes');
  const out=path.resolve(__dirname,'../data_wantgoo_margin/html-captures');
  const capturedAt=new Date().toISOString();
  const evidence={};
  fs.mkdirSync(out,{recursive:true});
  for(const [scope,v] of Object.entries(captured)){
    const sha=crypto.createHash('sha256').update(v.html).digest('hex');
    const filename=scope+'-'+sha+'.html';
    if(!fs.existsSync(path.join(out,filename)))fs.writeFileSync(path.join(out,filename),v.html,{flag:'wx'});
    evidence[scope]={filename,sha256:sha,anchor:v.snapshot.anchor};
  }
  for(const date of dates){
    const file=path.join(out,date+'.json');
    const data={schema_version:1,date,status:'PARTIAL',captured_at:capturedAt,snapshot_semantics:'retrospective_displayed_values_not_original_capture',evidence,scopes:Object.fromEntries(Object.entries(maps).map(([scope,map])=>[scope,map.get(date)]))};
    if(!fs.existsSync(file))fs.writeFileSync(file,JSON.stringify(data,null,2)+'\n',{flag:'wx'});
    console.log('Preserved '+date);
  }
  console.log(JSON.stringify({requested:[start,end],matched_dates:dates,coverage:'visible rows only; not full trading calendar verification'}));
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={parseTable,SCOPES};
