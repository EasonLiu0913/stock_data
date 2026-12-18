'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {evaluateModelPopulation}=require('../scripts/evaluate_model_population');
test('empty model population has separate groups',()=>{
 const r=evaluateModelPopulation({entries:[]});
 assert.deepEqual(r.groups,{LIVE_PREOPEN:{verified:0,hits:0},DELAYED_PREOPEN:{verified:0,hits:0}});
});
test('requires entries and committed evidence',()=>{
 assert.throws(()=>evaluateModelPopulation({}),/Entries/);
 assert.throws(()=>evaluateModelPopulation({entries:[{date:'20261218',version:'v1',commit:'invalid',outcomes:[]}]}));
});
