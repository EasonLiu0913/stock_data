'use strict';
const fs = require('node:fs');
const path = require('node:path');
function validRow(row) {
  const numeric = v => v !== null && v !== undefined && /^\d+(?:\.\d+)?$/.test(String(v));
  return !!row && ['Price','Open','High','Low','Volume','SMA5'].every(k => numeric(row[k])) && Number(row.Price)>0;
}
function stockCodes(csv) {
  return [...new Set(csv.split(/\r?\n/).slice(1).map(line=>line.split(',')[0].trim().replace(/^"|"$/g,'')).filter(code=>/^\d+/.test(code)))].sort();
}
function plan(codes,data,failed,date) {
  if (!codes.length || !Array.isArray(failed) || !data || typeof data !== 'object' || Array.isArray(data)) throw Error('Invalid SMA checkpoint or universe');
  const key=date.replace(/^(\d{4})(\d{2})(\d{2})$/,'$1/$2/$3');
  const pending=codes.filter(code=>!validRow(data[code]?.[key]));
  const pendingSet=new Set(pending);
  return {total:codes.length,valid:codes.length-pending.length,pending,failed_pending:failed.filter(x=>pendingSet.has(String(x.stock))).length};
}
function read(root,date) {
  if (!/^20\d{6}$/.test(date)) throw Error('Invalid date');
  const dir=path.join(root,'data_fubon');
  const file=path.join(dir,'fubon_'+date+'_sma.json');
  const failedFile=path.join(dir,'fubon_'+date+'_sma_failedList.json');
  const codes=stockCodes(fs.readFileSync(path.join(root,'data_twse/twse_industry.csv'),'utf8'));
  const data=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{};
  const failed=fs.existsSync(failedFile)?JSON.parse(fs.readFileSync(failedFile,'utf8')):[];
  return {...plan(codes,data,failed,date),quality:require('./sma_quality_gate').readGate(root,date,codes,data),file_exists:fs.existsSync(file),failed_file_exists:fs.existsSync(failedFile)};
}
module.exports={validRow,stockCodes,plan,read};
if(require.main===module) {
  if(process.argv.includes('--self-test')){
    const a=require('node:assert/strict'), d='20261204', k='2026/12/04', row={Price:'10',Open:'9',High:'11',Low:'8',Volume:'0',SMA5:'9'};
    a.deepEqual(plan(['1','2','3'],{'1':{[k]:row},'2':{[k]:{Price:'10'}}},[{stock:'1'},{stock:'2'}],d).pending,['2','3']);
    a.equal(plan(['1'],{'1':{[k]:row}},[{stock:'1'}],d).pending.length,0);
    a.equal(plan(['1'],{},[],d).pending.length,1);
    a.equal(validRow({...row,SMA5:null}),false);
    a.deepEqual(stockCodes('code,name\n1101,A\n"1102",B\n1101,A\n'),['1101','1102']);
    console.log('SMA incremental plan self-test passed');
  }else console.log(JSON.stringify(read(path.resolve(__dirname,'..'),process.argv[2])));
}
