'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {observation,writeObservation,loadPrioritySet,partitionStocks,selectProbe,planBatches,validateReceipt}=require('../scripts/lib/cathay_retry_priority');
function dir(t) {
    const root=fs.mkdtempSync(path.join(os.tmpdir(),'cathay-priority-'));
    t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
    return root;
}
function save(root,date,run,success=[],failed=[],untouched=[],attempt='1',now='2026-12-31T08:00:00Z') {
    const p={date,stocks:Object.fromEntries(success.map(c=>[c,{}])),failedStocks:failed.map(code=>({code})),unavailableStocks:untouched.map(code=>({code}))};
    const r=observation(p,String(run),attempt,now);
    const name=`${r.date}-${r.run_id}-${r.run_attempt}.json`;
    fs.writeFileSync(path.join(root,name),JSON.stringify(r));
    return r;
}
const stocks=arr=>arr.map(code=>({code}));
const codes=arr=>arr.map(x=>x.code);

test('prior failures move to independent tail batches and ordinary order is stable',()=>{
    const p=new Set(['00657K','2330']);
    const input=stocks(['0050','2330','00636K','00657K','2317']);
    const groups=partitionStocks(input,p);
    assert.deepEqual(codes(groups.ordinary),['0050','00636K','2317']);
    assert.deepEqual(codes(groups.deferred),['2330','00657K']);
    const batches=planBatches(input,p,2);
    assert.deepEqual(batches.map(x=>[x.group,codes(x.stocks),x.start,x.end]),[
      ['ordinary',['0050','00636K'],1,2],['ordinary',['2317'],3,3],['deferred',['2330','00657K'],4,5]
    ]);
});
test('a success restores original sequence on next trading day; still-failed remains deferred',t=>{
    const root=dir(t);
    save(root,'2026-12-30',100,['2330'],['00636K','00657K','00668K']);
    save(root,'2026-12-31',101,['00636K'],['00657K'],['00668K']);
    const p=loadPrioritySet('2027-01-04',[root]);
    assert.deepEqual([...p].sort(),['00657K','00668K']);
    assert.deepEqual(codes(partitionStocks(stocks(['0050','00636K','00657K','00668K','2330']),p).ordinary),['0050','00636K','2330']);
});
test('unattempted and official no-trade do not create or clear a failure',t=>{
    const root=dir(t);
    save(root,'2026-12-30',100,[],['00636K']);
    save(root,'2026-12-31',101,[],[],['00636K','00657K']);
    assert.deepEqual([...loadPrioritySet('2027-01-04',[root])],['00636K']);
});
test('historical ordering ignores target-day and future observations, even with larger run IDs',t=>{
    const root=dir(t);
    save(root,'2026-12-30',100,[],['00636K']);
    save(root,'2026-12-31',101,['00636K'],['2330']);
    save(root,'2027-01-04',102,[],['00657K']);
    assert.deepEqual([...loadPrioritySet('2026-12-31',[root])],['00636K']);
    assert.deepEqual([...loadPrioritySet('2027-01-04',[root])],['2330']);
});
test('same-date success wins; newer historical backfill cannot undo a later trading-date recovery',t=>{
    const root=dir(t);
    save(root,'2026-12-30',100,[],['00636K'],[],'1','2026-12-31T08:00:00Z');
    save(root,'2026-12-31',101,['00636K'],[],[],'1','2026-12-31T09:00:00Z');
    save(root,'2026-12-30',102,[],['00636K'],[],'1','2027-01-03T08:00:00Z');
    assert.deepEqual([...loadPrioritySet('2027-01-04',[root])],[]);
    save(root,'2026-12-31',103,[],['00636K'],[],'1','2027-01-03T09:00:00Z');
    assert.deepEqual([...loadPrioritySet('2027-01-04',[root])],[]);
    save(root,'2026-12-31',103,['00636K'],[],[],'2','2027-01-03T10:00:00Z');
    assert.deepEqual([...loadPrioritySet('2027-01-04',[root])],[]);
});
test('checkpoint is atomic, failed codes removed on success, raw market fields never serialized',t=>{
    const root=dir(t);const env={CATHAY_RETRY_OBSERVATIONS_DIR:root,GITHUB_RUN_ID:'100',GITHUB_RUN_ATTEMPT:'1'};
    writeObservation({date:'2026-12-30',stocks:{'2330':{privateData:1}},failedStocks:[{code:'00636K',error:'failure'}]},env);
    writeObservation({date:'2026-12-30',stocks:{'2330':{},'00636K':{}},failedStocks:[{code:'00636K'}]},env);
    assert.deepEqual(fs.readdirSync(root),['20261230-100-1.json']);
    const s=JSON.parse(fs.readFileSync(path.join(root,'20261230-100-1.json')));
    assert.deepEqual(s.failed_codes,[]); assert.deepEqual(s.successful_codes,['00636K','2330']);
    assert.equal(JSON.stringify(s).includes('privateData'),false);
});
test('malformed receipt is not used as actual failure evidence',t=>{
    const root=dir(t);
    fs.writeFileSync(path.join(root,'20261230-100-1.json'),JSON.stringify({schema_version:1,date:'20261231',failed_codes:['2330']}));
    const warnings=[];
    assert.deepEqual([...loadPrioritySet('2027-01-04',[root],x=>warnings.push(x))],[]);
    assert.equal(warnings.length,1);
    assert.throws(()=>validateReceipt({},'20261230-100-1.json'));
});
test('normal batch behavior unchanged with empty failure history; only deferred retained when all normal success',()=>{
    const input=stocks(['0050','2330','00636K']);
    assert.deepEqual(planBatches(input,new Set(),2).map(x=>codes(x.stocks)),[['0050','2330'],['00636K']]);
    assert.deepEqual(planBatches(stocks(['00636K']),new Set(['00636K']),2).map(x=>x.group),['deferred']);
});
test('probe respects previous failure ordering and does not re-probe on verified retry',()=>{
    const p=new Set(['2330','00636K']);
    const input=stocks(['2330','0050','00636K','2317']);
    assert.equal(selectProbe(input,p,()=>true,false).code,'0050');
    assert.equal(selectProbe(input,p,()=>true,true),null);
    assert.equal(selectProbe(stocks(['2330','00636K']),p,()=>true,false).code,'2330');
});
test('daily and range workflows persist priority receipts independently of complete-only data publication',()=>{
    const w=fs.readFileSync(path.join(__dirname,'../.github/workflows/crawl-fubon-broker-details.yml'),'utf8');
    assert.equal((w.match(/export CATHAY_RETRY_OBSERVATIONS_DIR=/g)||[]).length,2);
    assert.equal((w.match(/run: bash scripts\/persist_cathay_retry_priority.sh/g)||[]).length,2);
    assert.match(w,/Commit and push verified complete day/);
    const c=fs.readFileSync(path.join(__dirname,'../scripts/crawl_fubon_broker_details.js'),'utf8');
    assert.match(c,/const probe = retryPriority\.selectProbe/);
    assert.match(c,/retryPriority\.planBatches\(pending, priority/);
    assert.equal((c.match(/persistWorkingCheckpoint\(filePath,payload,isoDate,universe,evidence\);/g)||[]).length,3);
    assert.match(c,/function persistWorkingCheckpoint[\s\S]*?retryPriority\.writeObservation\(payload\);/);
});
