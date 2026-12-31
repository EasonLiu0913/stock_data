#!/usr/bin/env node
'use strict';
// Compatibility entry point for the unchanged institutional workflow and output paths.
const path=require('node:path');
const {run}=require('./build_twse_institutional_daily');
function target(argv){
 const i=argv.indexOf('--date');if(i>=0)return argv[i+1];
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23'}).formatToParts().map(x=>[x.type,x.value]));
 const day=new Date(Date.UTC(+parts.year,+parts.month-1,+parts.day));
 if(+parts.hour<14)day.setUTCDate(day.getUTCDate()-1);
 return day.toISOString().slice(0,10).replaceAll('-','');
}
if(require.main===module){try{console.log(JSON.stringify(run(path.resolve(__dirname,'..'),target(process.argv.slice(2)))));}catch(e){console.error(e.stack||e.message);process.exitCode=1}}
module.exports={target};
