'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {classifyExecution}=require('../scripts/prediction_execution_policy');
const classify=time=>classifyExecution({forecastDate:'2026-12-15',now:Date.parse(time)});
test('preopen execution is eligible for prospective classification',()=>{const p=classify('2026-12-15T08:59:59+08:00');assert.equal(p.prediction_mode,'prospective');assert.equal(p.eligible_for_preopen_performance,true);});
test('exact cutoff and intraday execution require PIT',()=>{for(const t of ['09:00:00','12:00:00','13:30:00','23:59:59']){const p=classify('2026-12-15T'+t+'+08:00');assert.equal(p.prediction_mode,'delayed_reconstruction');assert.equal(p.requires_pit_verification,true);assert.equal(p.eligible_for_preopen_performance,false);assert.equal(p.decision_cutoff,'2026-12-15T01:00:00.000Z');}});
test('next day is historical, not live',()=>assert.equal(classify('2026-12-16T00:00:00+08:00').prediction_mode,'historical_reconstruction'));
test('before target day cannot count as preopen under this policy',()=>assert.equal(classify('2026-12-14T23:59:59+08:00').eligible_for_preopen_performance,false));
test('invalid dates are rejected',()=>assert.throws(()=>classifyExecution({forecastDate:'2026-02-30',now:Date.now()})));

const {classifyPublication}=require('../scripts/prediction_execution_policy');
const validAudit={forecast_date:'20261215',decision_cutoff:'2026-12-15T09:00:00+08:00',full_model_input_closure_verified:true,prediction_allowed:true,pre_cutoff_anchor:'a'.repeat(40),input_closure_sha256:'b'.repeat(64)};
const publish=(time,pitAudit)=>classifyPublication({forecastDate:'2026-12-15',now:Date.parse(time),pitAudit});
test('prospective publication classification remains unchanged',()=>{const p=publish('2026-12-15T08:59:59+08:00');assert.equal(p.publication_status,'LIVE_PREOPEN');assert.equal(p.eligible_for_preopen_performance,true);});
test('verified delayed publication never counts as actual preopen performance',()=>{for(const time of ['2026-12-15T09:00:00+08:00','2026-12-15T11:30:00+08:00','2026-12-15T15:00:00+08:00','2026-12-16T11:30:00+08:00']){const p=publish(time,validAudit);assert.equal(p.publication_status,'DELAYED_PREOPEN');assert.equal(p.eligible_for_model_performance,true);assert.equal(p.eligible_for_preopen_performance,false);assert.equal(p.research_only,false);}});
test('missing or incomplete audit remains research only',()=>{for(const audit of [null,{},...Object.keys(validAudit).map(k=>({...validAudit,[k]:null})),{...validAudit,forecast_date:'20261216'},{...validAudit,decision_cutoff:'2026-12-15T10:00:00+08:00'},{...validAudit,prediction_allowed:false},{...validAudit,full_model_input_closure_verified:false}]){const p=publish('2026-12-15T11:30:00+08:00',audit);assert.equal(p.publication_status,'DELAYED_RESEARCH');assert.equal(p.eligible_for_model_performance,false);assert.equal(p.research_only,true);}});
test('before target day cannot be authorized as delayed preopen',()=>{assert.equal(publish('2026-12-14T23:59:59+08:00',validAudit).publication_status,'DELAYED_RESEARCH');});
