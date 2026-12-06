'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {validateSnapshotMetrics} = require('../scripts/verify_market_environment');
const keys=['sox_change_1d_pct','sox_return_3d_pct','tsm_adr_change_1d_pct','twse_change_1d_pct','twse_return_3d_pct','twse_minus_sox_3d_pct_points','foreign_futures_net_contracts','foreign_futures_net_change_contracts','market_risk_score','adr_sox_nasdaq_market_risk'];
const fixture=()=>({metrics:Object.fromEntries(keys.map(k=>[k,0]))});
test('genuine zeros are valid metrics',()=>assert.doesNotThrow(()=>validateSnapshotMetrics(fixture())));
test('numeric strings remain compatible',()=>{const p=fixture();p.metrics.market_risk_score='25';assert.doesNotThrow(()=>validateSnapshotMetrics(p));});
for(const [name,value] of [['null',null],['undefined',undefined],['blank',''],['whitespace',' '],['boolean',false],['array',[]],['object',{}],['NaN',NaN],['infinity',Infinity]]) {
 test('reject '+name+' metric',()=>{const p=fixture();p.metrics.market_risk_score=value;assert.throws(()=>validateSnapshotMetrics(p),/finite number/);});
}
test('reject risk outside range',()=>{const p=fixture();p.metrics.market_risk_score=101;assert.throws(()=>validateSnapshotMetrics(p),/0-100/);});
