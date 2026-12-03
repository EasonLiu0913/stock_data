'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {fetchTwseForeignInvestors, fetchTwseForeignInvestorsOnce, validatePayload} = require('../scripts/crawl_twse_institutional_investors');
const date = '20261202';
const payload = {stat:'OK',date,fields:Array.from({length:19},(_,i)=>String(i)),data:[Array(19).fill('0')]};
const ok = () => new Response(JSON.stringify(payload),{status:200,headers:{'content-type':'application/json'}});
const err = status => new Response('temporary error',{status});
test('stable first URL, explicit cache bust only when requested',async()=>{
  const urls=[];
  const fetchImpl=async(url)=>{urls.push(new URL(url));return ok()};
  await fetchTwseForeignInvestorsOnce(date,{fetchImpl});
  await fetchTwseForeignInvestorsOnce(date,{fetchImpl,cacheBust:true});
  assert.equal(urls[0].searchParams.get('date'),date);
  assert.equal(urls[0].searchParams.has('_'),false);
  assert.equal(urls[1].searchParams.has('_'),true);
});
test('504 and 502 retry even with legacy maxRetries zero',async()=>{
  const responses=[err(504),err(502),ok()];const delays=[];
  const actual=await fetchTwseForeignInvestors(date,{maxRetries:0,httpRetries:2,fetchImpl:async()=>responses.shift(),sleepImpl:async(ms)=>delays.push(ms)});
  assert.deepEqual(actual,payload);assert.deepEqual(delays,[15000,30000]);
});
test('503 preserves long cooldown',async()=>{
  const responses=[err(503),err(503),ok()];const delays=[];
  await fetchTwseForeignInvestors(date,{maxRetries:0,httpRetries:2,rateLimitCooldownMs:180000,fetchImpl:async()=>responses.shift(),sleepImpl:async(ms)=>delays.push(ms)});
  assert.deepEqual(delays,[180000,360000]);
});
test('429 never bypasses legacy retry limit',async()=>{
  let calls=0;
  await assert.rejects(fetchTwseForeignInvestors(date,{maxRetries:0,httpRetries:2,fetchImpl:async()=>{calls++;return err(429)},sleepImpl:async()=>assert.fail('unexpected retry')}),/429/);
  assert.equal(calls,1);
});
test('persistent gateway failures terminate within HTTP retry budget',async()=>{
  let calls=0;
  await assert.rejects(fetchTwseForeignInvestors(date,{maxRetries:0,httpRetries:2,fetchImpl:async()=>{calls++;return err(504)},sleepImpl:async()=>{}}),/504/);
  assert.equal(calls,3);
});
test('invalid payload rejected',()=>{
  assert.throws(()=>validatePayload({...payload,stat:'error'}));
  assert.throws(()=>validatePayload({...payload,data:[]}));
  assert.throws(()=>validatePayload({...payload,data:[['short']]}));
});
