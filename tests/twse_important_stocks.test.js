'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {rankImportantStocks}=require('../scripts/twse_important_stocks');
const date='20261214';
const market={date,stat:'OK',tables:[{fields:['證券代號','成交金額'],data:Array.from({length:900},(_,i)=>[String(1000+i),String(900-i)])}]};
test('dynamic ranking and sentinels',()=>{const r=rankImportantStocks({date,market});assert.equal(r.ok,true);assert.ok(r.core.includes('1000'));assert.ok(r.core.includes('2330'));assert.ok(r.important.includes('1199'));assert.ok(!r.important.includes('1200'));});
test('wrong date fails closed',()=>assert.equal(rankImportantStocks({date:'20261215',market}).ok,false));
test('duplicate rows fail closed',()=>{const m=structuredClone(market);m.tables[0].data[1]=m.tables[0].data[0];assert.equal(rankImportantStocks({date,market:m}).ok,false);});
