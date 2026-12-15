'use strict';
const fs=require('node:fs'),path=require('node:path');
const {validRow,stockCodes}=require('./sma_incremental_plan');
const {writeJsonAtomic,loadTwseTradingCalendar}=require('./lib/range_backfill');
const validPoint=p=>!!p&&validRow({Price:p.price,Open:p.open,High:p.high,Low:p.low,Volume:p.volume,SMA5:p.sma5});
function mergePoints(current,incoming,dates){
 if(!current||typeof current!=='object'||Array.isArray(current)||!incoming||typeof incoming!=='object'||Array.isArray(incoming))throw Error('Invalid history object');
 const merged={...current};let added=0;
 for(const d of dates)if(!validPoint(merged[d])&&validPoint(incoming[d])){merged[d]=incoming[d];added++;}
 return {merged,added};
}
function restore(root,source,start,end){
 const calendar=loadTwseTradingCalendar(path.join(root,'data_twse_market_chart/market_chart.json'));
 if(!/^20\d{6}$/.test(start)||!/^20\d{6}$/.test(end)||start>end||start<calendar.firstDate||end>calendar.lastDate)throw Error('Invalid restore range');
 const dates=calendar.dates.filter(d=>d>=start&&d<=end).map(d=>d.replace(/^(\d{4})(\d{2})(\d{2})$/,'$1/$2/$3'));
 if(!dates.length)throw Error('No trading dates');
 const codes=stockCodes(fs.readFileSync(path.join(root,'data_twse/twse_industry.csv'),'utf8'));
 const dir=path.join(root,'data_history_sma');
 let added=0;
 for(const code of codes){
  if(!/^\d+[A-Z]?$/.test(code))continue;
  const src=path.join(source,code+'.json'),dst=path.join(dir,code+'.json');
  if(!fs.existsSync(src))continue;
  if(!fs.lstatSync(src).isFile())throw Error('Invalid checkpoint file');
  const current=fs.existsSync(dst)?JSON.parse(fs.readFileSync(dst,'utf8')):{};
  const result=mergePoints(current,JSON.parse(fs.readFileSync(src,'utf8')),dates);
  if(result.added)writeJsonAtomic(dst,result.merged);
  added+=result.added;
 }
 return added;
}
if(require.main===module)console.log(JSON.stringify({restored_points:restore(path.resolve(__dirname,'..'),process.argv[2],process.argv[3],process.argv[4])}));
module.exports={mergePoints,restore};
