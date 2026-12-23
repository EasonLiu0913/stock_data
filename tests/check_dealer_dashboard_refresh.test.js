'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {needsRefresh}=require('../scripts/check_dealer_dashboard_refresh');
const {daily,t86Path}=require('../scripts/build_dealer_active_dashboard');
const date='20261223',paths=Object.values(daily).map(fn=>fn(date));
test('unchanged validated source skips all dashboard refresh work',()=>assert.deepEqual(needsRefresh({dates:[date],paths,unchanged:true},date),{target_date:date,ready:true,needs_refresh:false}));
test('changed complete date is eligible, missing source or wrong date is not',()=>{assert.equal(needsRefresh({dates:[date],paths,unchanged:false},date).needs_refresh,true);assert.equal(needsRefresh({dates:[date],paths:paths.slice(1),unchanged:false},date).needs_refresh,false);assert.equal(needsRefresh({dates:['20261222'],paths,unchanged:false},date).needs_refresh,false);});
test('exact date T86 fallback may complete institutional inputs, but never supplies prices',()=>{assert.equal(needsRefresh({dates:[date],paths:[daily.price(date),t86Path(date)],unchanged:false},date).needs_refresh,true);assert.equal(needsRefresh({dates:[date],paths:[t86Path(date)],unchanged:false},date).needs_refresh,false);});
