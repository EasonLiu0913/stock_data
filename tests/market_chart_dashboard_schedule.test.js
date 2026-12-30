'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');
const {chartSlots,dashboardSlots,resolveSlot}=require('../scripts/market_chart_dashboard_schedule');
for(const [slots,file] of [[chartSlots,'build-twse-market-chart.yml'],[dashboardSlots,'build-tsmc-equipment-demand-dashboard.yml']]){
 test(file+' registry matches cron',()=>{assert.deepEqual([...fs.readFileSync('.github/workflows/'+file,'utf8').matchAll(/- cron: '([^']+)'/g)].map(m=>m[1]),slots.map(s=>s.schedule));});
 for(const s of slots)for(const day of ['2026-12-07','2026-12-11']){
  test(file+' '+day+' '+s.schedule,()=>{const a=Date.parse(day+'T00:00:00+08:00')+s.anchor*60000,c=a-s.advance*60000;const run=now=>resolveSlot({slots,schedule:s.schedule,createdAt:new Date(c).toISOString(),now,holidays:new Set()});assert.equal(run(a).target_date,day.replaceAll('-',''));assert.equal(run(a).collection_due,true);if(s.advance)assert.equal(run(c).collection_due,false);});
 }
}

const os=require('node:os');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const workflow=fs.readFileSync('.github/workflows/build-tsmc-equipment-demand-dashboard.yml','utf8');
const parentWorkflow=fs.readFileSync('.github/workflows/build-twse-market-chart.yml','utf8');
const body=workflow.match(/      - name: Build daily dashboard payload\n[\s\S]*?        run: \|\n([\s\S]*?)\n      - name: Verify dashboard freshness before commit/)[1].split('\n').map(l=>l.replace(/^          /,'')).join('\n');
test('caller passes the date from the same validated chart refresh',()=>{
 const handoff=parentWorkflow.split('  refresh-tsmc-equipment-dashboard:')[1].split('\n  refresh_mops_revenue_events:')[0];
 assert.match(handoff,/needs: \[market-chart-gate, route-and-daily-refresh\]/);
 assert.match(handoff,/target_date: \$\{\{ needs\.route-and-daily-refresh\.outputs\.target_date \}\}/);
 assert.match(handoff,/market-chart-gate\.outputs\.ready == 'true'/);
 assert.match(workflow,/workflow_call:\n    inputs:\n      target_date:[\s\S]*?required: false/);
});
function runBuild({target='',event='schedule',latest='20261230',schedule='30 5 * * 1,2,3,4,5',due=true,unknown=false}={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'market-dashboard-test-'));
 try{
  assert.equal(spawnSync('git',['init','-q'],{cwd:dir}).status,0);
  fs.mkdirSync(path.join(dir,'scripts'));fs.mkdirSync(path.join(dir,'data_twse_market_chart'));
  fs.writeFileSync(path.join(dir,'data_twse_market_chart/market_chart.json'),JSON.stringify({data:[{date:latest}]}));
  fs.writeFileSync(path.join(dir,'scripts/market_chart_dashboard_schedule.js'),`console.log(JSON.stringify({target_date:'20261230',collection_due:${due},is_trading_date:true}));require('node:fs').writeFileSync('resolver-called','yes');${unknown?"process.exit(1)":""}`);
  fs.writeFileSync(path.join(dir,'scripts/build_tsmc_equipment_demand_dashboard_data.js'),"require('node:fs').writeFileSync('dashboard.json','{}')");
  const r=spawnSync('bash',['-c',body],{cwd:dir,encoding:'utf8',env:{...process.env,HANDOFF_TARGET_DATE:target,GITHUB_EVENT_NAME:event,EVENT_SCHEDULE:schedule,DASHBOARD_PAYLOAD:'dashboard.json',GITHUB_OUTPUT:'outputs',GITHUB_STEP_SUMMARY:'summary'}});
  const output=fs.existsSync(path.join(dir,'outputs'))?fs.readFileSync(path.join(dir,'outputs'),'utf8'):'';
  return {status:r.status,stdout:r.stdout,stderr:r.stderr,output,resolver:fs.existsSync(path.join(dir,'resolver-called')),built:fs.existsSync(path.join(dir,'dashboard.json'))};
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
}
test('actual inherited chart cron builds from caller date without dashboard schedule lookup',()=>{
 const r=runBuild({target:'20261230',unknown:true});assert.equal(r.status,0,r.stderr);assert.equal(r.resolver,false);assert.equal(r.built,true);assert.match(r.output,/ready=true/);
});
test('manual caller passes explicit date through same readiness check',()=>{
 const r=runBuild({target:'20261230',event:'workflow_dispatch',latest:'20261229'});assert.equal(r.status,0);assert.equal(r.built,false);assert.match(r.output,/ready=false/);
});
test('stale chart cannot be published from scheduled handoff',()=>{
 const r=runBuild({target:'20261230',latest:'20261229'});assert.equal(r.status,0);assert.equal(r.resolver,false);assert.equal(r.built,false);assert.match(r.output,/ready=false/);
});
test('invalid caller date fails closed',()=>{
 const r=runBuild({target:'2026-12-30'});assert.equal(r.status,1);assert.equal(r.built,false);assert.match(r.stderr,/Invalid caller trading date/);
});
test('standalone schedule still resolves its original cron and honors not due',()=>{
 const r=runBuild({schedule:'0 6 * * 1,2,3,4,5',due:false});assert.equal(r.status,0);assert.equal(r.resolver,true);assert.equal(r.built,false);assert.match(r.output,/ready=false/);
});
test('unknown standalone schedule remains a failure',()=>{
 const r=runBuild({unknown:true});assert.equal(r.status,1);assert.equal(r.resolver,true);assert.equal(r.built,false);
});
test('standalone manual refresh retains latest-data builder',()=>{
 const r=runBuild({event:'workflow_dispatch'});assert.equal(r.status,0,r.stderr);assert.equal(r.resolver,false);assert.equal(r.built,true);
});
