'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {evaluate}=require('../scripts/sma_quality_gate');
const date='20261214',key='2026/12/14';
function fixture(){
 const codes=['1101','2330','2317','2882',...Array.from({length:1000},(_,i)=>String(4000+i))];
 const data=Object.fromEntries(codes.map(c=>[c,{[key]:{Price:10,Open:10,High:11,Low:9,Volume:1,SMA5:10}}]));
 const market={date,stat:'OK',tables:[{fields:['證券代號','成交金額'],data:codes.map((c,i)=>[c,String(2000-i)])}]};
 return {date,codes,data,market};
}
test('non-core missing row does not block publication',()=>{const f=fixture();delete f.data['4999'];assert.equal(evaluate(f).pass,true);});
test('missing core row blocks publication',()=>{const f=fixture();delete f.data['2330'];assert.equal(evaluate(f).pass,false);});
test('future official ranking is rejected',()=>{const f=fixture();f.market.date='20261215';assert.equal(evaluate(f).pass,false);});
test('whole market coverage below threshold blocks publication',()=>{const f=fixture();for(let i=4900;i<5000;i++)delete f.data[String(i)];assert.equal(evaluate(f).pass,false);});
test('important stock coverage below 98 percent blocks publication',()=>{const f=fixture();for(let i=4100;i<4105;i++)delete f.data[String(i)];assert.equal(evaluate(f).pass,false);});
