'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {summary,normalizeDates,expand}=require('../scripts/write_daily_monitor_workflow_summary');
test('missing target date skips validation, green run never claims today success',()=>{const a=summary({dates:[],ids:['P0-09'],jobStatus:'success',build(){throw Error('must not run')}});assert.match(a,/未驗收/);assert.match(a,/無已確認的目標日期/)});
test('content pass without committed proof is explicitly unverified',()=>{const build=()=>({rows:[{id:'P0-09',label:'SMA',status:'PASS',evidence:['f'],actual_date:'20261224',valid_count:10,expected_count:10,reason:'內容通過'}]});const a=summary({dates:['20261224'],ids:['P0-09'],jobStatus:'success',build,tracked:()=>false});assert.match(a,/尚未確認已 Commit/);assert.doesNotMatch(a,/🟢/);const b=summary({dates:['20261224'],ids:['P0-09'],jobStatus:'success',skipReason:'already_exists',build,tracked:()=>true});assert.match(b,/已完整，跳過重抓/);assert.match(b,/🟢 已驗收/)});
test('canonical dates, dependencies and multiple dates',()=>{assert.deepEqual(normalizeDates('20261224,2026-12-23 junk 20260230'),['20261223','20261224']);assert.deepEqual(expand(['P2-07']),['P2-05','P2-06','P2-07'])});
