'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {evaluateMarginQuality}=require('../scripts/twse_margin_quality_gate');
const date='20261214';
const market={date,stat:'OK',tables:[{fields:['證券代號','成交金額'],data:Array.from({length:900},(_,i)=>[String(1000+i),String(900-i)])}]};
function evaluate(missing=[],override={}){return evaluateMarginQuality({date,market,records:Array.from({length:900},(_,i)=>({code:String(1000+i),marginBalanceLots:1,valuationPrice:missing.includes(i)?null:10})),excludedCodes:new Set(),financingAmount:100,numerator:200,...override});}
test('complete ratio',()=>assert.equal(evaluate().valuationStatus,'COMPLETE'));
test('minor noncore gap is lower bound',()=>{const r=evaluate([800]);assert.equal(r.valuationStatus,'ACCEPTABLE_PARTIAL');assert.equal(r.observedRatioLowerBound,200);assert.equal(r.ratioKind,'LOWER_BOUND');});
test('core gap blocks',()=>assert.equal(evaluate([0]).valuationStatus,'PARTIAL'));
test('important coverage blocks',()=>assert.equal(evaluate([60,61,62,63,64]).valuationStatus,'PARTIAL'));
test('overall coverage blocks',()=>assert.equal(evaluate(Array.from({length:46},(_,i)=>500+i)).valuationStatus,'PARTIAL'));
test('wrong market date blocks partial',()=>assert.equal(evaluate([800],{market:{...market,date:'20261215'}}).valuationStatus,'PARTIAL'));
test('invalid denominator blocks',()=>assert.equal(evaluate([],{financingAmount:0}).valuationStatus,'PARTIAL'));
