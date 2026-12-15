'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {evaluateStockUniverse} = require('../scripts/verify_market_environment');
const date = '20261214', key = '2026/12/14';
function fixture() {
  const codes = Array.from({length: 1000}, (_, i) => String(1000+i));
  codes.push('2330','2317','2882','00981A');
  const market = {date,stat:'OK',tables:[{fields:['證券代號','成交金額'],data:codes.filter(c=>/^[1-9]\d{3}$/.test(c)).map((c,i)=>[c,String(100000-i)])}]};
  const data = Object.fromEntries(codes.map(c=>[c,{[key]:{Price:10,Open:9,High:11,Low:8,Volume:0,SMA5:9}}]));
  return {date,codes,data,market};
}
test('shared SMA gate accepts limited non-core missing rows including alphanumeric codes',()=>{
  const f=fixture(); delete f.data['1900']; delete f.data['00981A'];
  const q=evaluateStockUniverse(f);
  assert.equal(q.pass,true); assert.equal(q.total,1004); assert.equal(q.valid,1002);
  assert.ok(q.missing.includes('00981A'));
});
test('missing dynamic core stock fails despite high overall coverage',()=>{
  const f=fixture(); delete f.data['1001'];
  const q=evaluateStockUniverse(f); assert.equal(q.pass,false); assert.ok(q.core_missing.includes('1001'));
});
test('invalid core OHLC is excluded from quality coverage',()=>{
  const f=fixture(); f.data['1001'][key].High=8;
  const q=evaluateStockUniverse(f); assert.equal(q.pass,false); assert.ok(q.invalid_ohlc.includes('1001'));
});
test('null SMA5 is not a valid core observation',()=>{
  const f=fixture(); f.data['1001'][key].SMA5=null;
  assert.equal(evaluateStockUniverse(f).pass,false);
});
test('important coverage below 98 percent fails',()=>{
  const f=fixture(); for(let i=1080;i<1090;i++)delete f.data[String(i)];
  assert.equal(evaluateStockUniverse(f).pass,false);
});
test('overall coverage below 95 percent fails',()=>{
  const f=fixture(); for(let i=1800;i<1860;i++)delete f.data[String(i)];
  assert.equal(evaluateStockUniverse(f).pass,false);
});
test('wrong official ranking date fails closed',()=>{
  const f=fixture(); f.market.date='20261211';
  assert.equal(evaluateStockUniverse(f).pass,false);
});
test('wrong row date fails for a core stock',()=>{
  const f=fixture(); f.data['1001']={'2026/12/11':f.data['1001'][key]};
  assert.equal(evaluateStockUniverse(f).pass,false);
});
