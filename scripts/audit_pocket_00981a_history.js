'use strict';
const fs=require('node:fs'),path=require('node:path');
const {getTradingDayStatus,parseDate}=require('./lib/twse_trading_day');
const dir=path.resolve(__dirname,'../data_pocket');
const read=n=>JSON.parse(fs.readFileSync(path.join(dir,n),'utf8'));
const holdingsPattern=/^00981A_holdings_(\d{8})\.json$/;
const dates=fs.readdirSync(dir).map(n=>holdingsPattern.exec(n)?.[1]).filter(Boolean).sort();
if(!dates.length)throw Error('No dated holdings');
const latest=read('00981A_holdings_latest.json').summary.date;
const start=process.argv[2]||dates[0],end=process.argv[3]||latest;
const first=parseDate(start).date,last=parseDate(end).date;
if(first>last||end>latest)throw Error('Audit interval must end on or before latest holdings');
const index=read('files.json'),missing=[],invalid=[],markerIssues=[],indexIssues=[];
let tradingDays=0,validDays=0;
for(let d=new Date(first);d<=last;d.setUTCDate(d.getUTCDate()+1)){
  const date=d.toISOString().slice(0,10).replace(/-/g,'');
  const status=getTradingDayStatus(date);
  if(!status.calendarCovered)throw Error('Uncovered trading calendar '+date);
  if(!status.isTradingDay)continue;
  tradingDays++;
  const name='00981A_holdings_'+date+'.json',marker='00981A_update_'+date+'.json';
  if(!fs.existsSync(path.join(dir,name)))missing.push(date);
  else {
    try{
      const v=read(name);
      if(v.summary?.date!==date||!Array.isArray(v.holdings)||!v.holdings.length||v.summary.totalRows!==v.holdings.length||v.holdings.some(r=>r.date!==date))throw Error('Date or count mismatch');
      validDays++;
    }catch(e){invalid.push({date,reason:e.message});}
    if(!index.holdings.includes(name))indexIssues.push({date,file:name});
  }
  if(!fs.existsSync(path.join(dir,marker)))markerIssues.push({date,reason:'MISSING_MARKER'});
  else{
    try{const m=read(marker);if(m.updateDate!==date||m.holdings?.dataDate!==date||m.holdings?.file!==name)markerIssues.push({date,reason:'MARKER_HOLDINGS_DATE_MISMATCH',actual:m.holdings?.dataDate??null});}
    catch(e){markerIssues.push({date,reason:'INVALID_MARKER'});}
  }
}
const report={start,end,latest,tradingDays,validDays,missing,invalid,markerIssues,indexIssues,mode:'READ_ONLY_NO_NETWORK'};
console.log(JSON.stringify(report,null,2));
if(process.argv.includes('--strict')&&(missing.length||invalid.length||markerIssues.length||indexIssues.length))process.exitCode=1;
