'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {validateContext}=require('../scripts/load_pinned_prediction_context');
function fixture(){
 const forecastDate='20261217',baseDate='20261216',snapshot_id='20261217T083000+0800',captured_at='2026-12-17T00:30:00.000Z';
 const prefix='data_prediction_context/'+forecastDate+'/snapshots/'+snapshot_id+'/';
 const identity={forecast_date:forecastDate,base_trade_date:baseDate,snapshot_id,captured_at};
 const body={...identity,immutable:true,snapshot_type:'prediction_time_market_context',night_futures:{source_file:prefix+'night-futures.json'},external_market:{source_file:prefix+'external-market.json'}};
 const snapshot_hash=createHash('sha256').update(JSON.stringify(body)).digest('hex');
 return {forecastDate,baseDate,latest:{...identity,snapshot_hash,manifest_file:prefix+'manifest.json',night_futures_file:prefix+'night-futures.json',external_market_file:prefix+'external-market.json'},manifest:{...body,snapshot_hash},night:{target_date:forecastDate,trading_date:forecastDate,generated_at:captured_at,observed_at:captured_at,available:true,quote_timestamp:'2026-12-16T20:00:00Z'},external:{expected_market_date:baseDate,generated_at:captured_at,observed_at:captured_at,indicators:[{last_price:100,quote_timestamp:'2026-12-16T21:00:00Z',observed_at:captured_at}]}};
}
test('valid context yields deterministic payload fingerprint',()=>{const f=fixture();const e=validateContext(f);assert.match(e.context_payload_sha256,/^[a-f0-9]{64}$/);assert.deepEqual(validateContext(f),e);});
test('modified manifest and cross-date pointers rejected',()=>{let f=fixture();f.manifest.immutable=false;assert.throws(()=>validateContext(f));f=fixture();f.latest.manifest_file='../other.json';assert.throws(()=>validateContext(f));f=fixture();f.baseDate='20261215';assert.throws(()=>validateContext(f));});
test('post-cutoff and missing quote evidence rejected',()=>{let f=fixture();f.night.quote_timestamp='2026-12-17T01:00:00Z';assert.throws(()=>validateContext(f));f=fixture();delete f.external.indicators[0].quote_timestamp;assert.throws(()=>validateContext(f));f=fixture();f.external.indicators[0].quote_timestamp='2026-12-17T01:01:00Z';assert.throws(()=>validateContext(f));});
test('future observation or mismatched capture rejected',()=>{const f=fixture();f.external.observed_at='2026-12-17T00:31:00Z';assert.throws(()=>validateContext(f));});
