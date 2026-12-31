'use strict';
const assert=require('node:assert/strict'),test=require('node:test'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const m=require('../scripts/build_daily_data_monitor');
function fixture(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'daily-data-monitor-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const put=(p,v)=>{const f=path.join(dir,p);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,typeof v==='string'?v:JSON.stringify(v));};put('config/twse_non_trading_days.json',{years:{'2026':['20261225'],'2027':['20270101']}});return {dir,put}}
test('canonical checklist has exactly 10/4/7 core rows, extra rows independent',()=>{assert.equal(m.CORE.length,21);assert.deepEqual(['P0','P1','P2'].map(g=>m.CORE.filter(x=>x[1]===g).length),[10,4,7]);assert.equal(new Set([...m.CORE,...m.EXTRA].map(x=>x[0])).size,21+m.EXTRA.length)});
test('date navigation respects Christmas, weekends and unknown year',()=>{const c={years:{'2026':['20261225'],'2027':['20270101']}};assert.deepEqual(m.datesToInspect('20261228',c,2),['20261228','20261224','20261223']);assert.equal(m.calendarStatus('20261225',c),'holiday');assert.equal(m.calendarStatus('20261226',c),'holiday');assert.equal(m.calendarStatus('20280103',c),'unknown');assert.equal(m.validDate('20260230'),false)});
test('green workflow is never considered data pass: absent date is waiting then missing',t=>{const {dir}=fixture(t),runs={'crawl-sma.yml':{id:123,status:'completed',conclusion:'success'}};const args={date:'20261224',root:dir,runs};const early=m.buildReport({...args,now:new Date('2026-12-24T09:00:00Z')});const late=m.buildReport({...args,now:new Date('2026-12-25T03:00:00Z'),mode:'final'});const find=(r,id)=>r.rows.find(x=>x.id===id);assert.equal(find(early,'P0-09').status,'NOT_DUE');assert.equal(find(late,'P0-09').status,'MISSING');assert.equal(find(late,'P0-09').latest_run.conclusion,'success');assert.equal(late.counts.core.pass,0);assert.equal(m.finalDecision(late),'NOT_COMPLETE')});
test('holiday is not a false failure, and date mismatches/partial data never pass',t=>{const {dir,put}=fixture(t);const holiday=m.buildReport({date:'20261225',root:dir,now:new Date('2026-12-26T02:00:00Z')});assert.equal(holiday.counts.core.applicable,0);assert.equal(m.finalDecision(holiday),'NOT_APPLICABLE');const f=m.pathsFor('20261224');put(f['P0-07'][0],{date:'20261223',status:'ready',valid_count:1,universe_count:1,completion_rate:100,quality_flags:{ok:true}});put(f['P0-07'][1],{'2330':{ForeignInvestors:{'115/12/24':1},InvestmentTrust:{'115/12/24':1},Dealers:{'115/12/24':1},DailyTotal:{'115/12/24':3}}});const r=m.buildReport({date:'20261224',root:dir,now:new Date('2026-12-25T04:00:00Z')});assert.equal(r.rows.find(x=>x.id==='P0-07').status,'PARTIAL');assert.equal(r.rows.find(x=>x.id==='P0-07').actual_date,'20261223')});
test('archive retains both progress and final for selected trading day',t=>{const {dir}=fixture(t),cal={years:{'2026':['20261225'],'2027':[]}},out=path.join(dir,'reports');const a=m.buildReport({root:dir,date:'20261224',now:new Date('2026-12-24T09:00:00Z')});m.writeReport(out,a,cal);const b=m.buildReport({root:dir,date:'20261224',mode:'final',now:new Date('2026-12-25T04:00:00Z')});m.writeReport(out,b,cal);const i=JSON.parse(fs.readFileSync(path.join(out,'index.json'),'utf8'));assert.equal(i.dates.length,1);assert.equal(i.dates[0].progress.file,'progress_20261224.json');assert.equal(i.dates[0].final.file,'final_20261224.json');assert.equal(i.row_definitions.length,m.CORE.length+m.EXTRA.length)});
test('next raw schedule does not promise actual execution time',t=>{const {dir,put}=fixture(t);put('.github/workflows/test.yml',"on:\n  schedule:\n    - cron: '0 8 * * 1-5'\n");assert.equal(m.nextSchedule('test.yml',dir,new Date('2026-12-24T07:55:00Z')),'2026-12-24T08:00:00.000Z');assert.equal(m.nextSchedule('none.yml',dir,new Date()),null)});
test('frontend dates and statuses separate reports from Action results',()=>{const h=fs.readFileSync(path.join(__dirname,'../public/daily-data-monitor.html'),'utf8');for(const id of ['datePick','dates','view','prev','next','today','status','refreshEvidence','metrics','cards','rows'])assert.ok(h.includes('id="'+id+'"'));assert.match(h,/實際產出 Action/);assert.match(h,/尚無對應產出 Run 證據/);assert.doesNotMatch(h,/最新 Action|liveRuns/);assert.match(h,/p\.blob_sha===a\.blob_sha/);assert.match(h,/尚無驗收紀錄/);assert.doesNotThrow(()=>new Function(h.match(/<script>([\s\S]*?)<\/script>/)[1]))});

test('missing primary output is not confused with upstream facts link',()=>{const h=fs.readFileSync(path.join(__dirname,'../public/daily-data-monitor.html'),'utf8');const render=new Function('r',`const report={source_commit:'a'.repeat(40)},repo='https://github.com/example/repo',esc=String;${h.slice(h.indexOf('function validFile'),h.indexOf('function production'))};return dataLocation(r);`);const html=render({id:'P2-06',status:'MISSING',data_file:null,evidence:['data_daily_gain_over_5/analysis-facts/20261223.json']});assert.match(html,/本項資料缺失/);assert.match(html,/上游依賴資料／狀態收據（非本項資料）/);assert.match(html,/analysis-facts\/20261223\.json/);assert.doesNotMatch(html,/開啟資料檔/);assert.doesNotMatch(render({id:'P2-06',status:'MISSING',data_file:null,evidence:[]}),/上游依賴資料/);});


test('00406A independent exact-date acceptance and registry use the same validator',t=>{
 const {dir,put}=fixture(t),ctbc=require('../scripts/lib/ctbc_00406a_acceptance');
 const date='20261229',asset=100000000,contracts=2,price=20000,notional=contracts*price*200;
 const sample={schema_version:1,etf_code:'00406A',date,source_status:'issuer_api_verified',source_url:'https://www.ctbcinvestments.com.tw/API/etf/ETFHoldingWeight',retrieved_at:'2026-12-29T10:28:00Z',assets_twd:asset,units:10000000,nav_twd:10,cash_twd:10000000,cash_pct:10,margin_twd:10000000,payables_twd:-1000,futures:[{code:'TX',contract_month:'202701',signed_contracts:contracts,reported_weight_pct:8,settlement_price:price,signed_notional_twd:notional}],options:[{code:'TX5',contract_month:'202612',option_type:'C',signed_contracts:-4,reported_weight_pct:-2,strike:null,execution_premium:null,exact_expiry_date:null}],short_call_contracts:4,long_futures_contracts:2,futures_reported_weight_pct:8,options_reported_weight_pct:-2};
 assert.deepEqual(ctbc.validateSnapshot(sample,date),[]);
 const build=(d=date,now='2026-12-30T03:00:00Z')=>m.buildReport({root:dir,date:d,now:new Date(now),rowIds:['X-10'],runs:{[ctbc.WORKFLOW]:{id:123,conclusion:'success'}}}).rows[0];
 assert.equal(m.EXTRA.find(r=>r[0]==='X-08')[2],'跨產業題材雷達');
 assert.equal(m.pathsFor(date)['X-10'][0],ctbc.snapshotPath(date));
 assert.equal(build('20261228').status,'NA');
 assert.equal(build('20261225').status,'NA');
 assert.equal(build(date,'2026-12-29T07:00:00Z').status,'NOT_DUE');
 assert.equal(build().status,'MISSING');
 assert.equal(build().data_file,null);
 put(ctbc.snapshotPath(date),sample);
 const passed=build();
 assert.equal(passed.status,'PASS');assert.equal(passed.actual_date,date);assert.equal(passed.valid_count,2);
 assert.equal(passed.data_file.path,ctbc.snapshotPath(date));assert.equal(passed.workflow,ctbc.WORKFLOW);
 assert.match(passed.reason,/台指期多單 2 口、賣出買權 4 口/);
 for(const patch of [{date:'20261228'},{short_call_contracts:5},{long_futures_contracts:3},{futures_reported_weight_pct:0},{nav_twd:0},{options:[{...sample.options[0],strike:20000}]},{futures:[{...sample.futures[0],signed_notional_twd:1}]},{options:null}]){
   put(ctbc.snapshotPath(date),{...sample,...patch});assert.equal(build().status,'FAILED');
 }
 const zero={...sample,futures:[],options:[],short_call_contracts:0,long_futures_contracts:0,futures_reported_weight_pct:0,options_reported_weight_pct:0};
 put(ctbc.snapshotPath(date),zero);assert.equal(build().status,'PASS');
 assert.ok(m.readPathsFor(date,{years:{'2026':['20261225']}},x=>x).includes(ctbc.snapshotPath(date)));
 const rule=require('../scripts/audit_scheduled_workflow_outputs').buildRules().find(r=>r.workflow===ctbc.WORKFLOW);
 assert.equal(rule.semantic,'market_date');assert.equal(rule.check({target_trade_date:'20261228'}).ok,true);
 const observedDate='20261230',observedPath=path.join(__dirname,'..',ctbc.snapshotPath(observedDate));
 const actual=fs.existsSync(observedPath)?JSON.parse(fs.readFileSync(observedPath,'utf8')):null;
 assert.equal(rule.check({target_trade_date:observedDate}).ok,ctbc.validateSnapshot(actual,observedDate).length===0);
});

test('corporate action independent calendar-date receipt validates complete sources and not historical bootstrap',t=>{
 const {dir,put}=fixture(t),corp=require('../scripts/lib/twse_corporate_actions');
 const date='20270101',id='20270101T0000Z-42-1',base=corp.ROOT_REL+'/observations/'+date+'/'+id,t0='2027-01-01T00:00:00Z',t1='2027-01-01T00:10:00Z',hash='a'.repeat(64);
 const latest={schema_version:1,date,scope:'TWSE',status:'verified',started_at:t0,finished_at:t1,run_id:'42',run_attempt:'1',capture_id:id,required_sources:[...corp.REQUIRED],sources:corp.REQUIRED.map(source_id=>({source_id,required:true,status:'verified_empty',row_count:0,observed_at:t0,url:'https://www.twse.com.tw/source',http_status:200,raw_sha256:hash,raw_path:base+'/'+source_id+'.json'}))};
 const receipt={schema_version:1,date,scope:'TWSE',registry_path:corp.REGISTRY,registry_sha256:hash,event_count:2252,latest,captures:[{path:base+'/manifest.json',capture_id:id,status:'verified',observed_at:t1,run_id:'42'}]};
 const build=d=>m.buildReport({root:dir,date:d,now:new Date('2027-01-02T04:00:00Z'),rowIds:['X-11']}).rows[0];
 assert.equal(build('20261230').status,'NA');
 assert.equal(build(date).status,'MISSING');
 put(corp.dayPath(date),receipt);const passed=build(date);
 assert.equal(passed.status,'PASS');assert.equal(passed.data_file.path,corp.dayPath(date));assert.equal(passed.valid_count,10);assert.equal(passed.workflow,corp.WORKFLOW);
 receipt.latest.sources[0].status='unverified';put(corp.dayPath(date),receipt);assert.equal(build(date).status,'PARTIAL');
 assert.ok(m.readPathsFor(date,{years:{'2026':['20261225'],'2027':['20270101']}},d=>d).includes(corp.dayPath(date)));
 const rule=require('../scripts/audit_scheduled_workflow_outputs').buildRules().find(r=>r.workflow===corp.WORKFLOW);
 assert.equal(rule.semantic,'calendar_date');assert.equal(rule.check({audit_date:'20261231'}).ok,true);assert.equal(rule.check({audit_date:'20270103'}).ok,false);
});

test('SMA backup row only accepted with exact official source receipt and row hash',t=>{
 const {dir,put}=fixture(t),date='20261224',key='2026/12/24',p=m.pathsFor(date)['P0-09'],crypto=require('node:crypto');
 const codes=Array.from({length:900},(_,i)=>String(1000+i)).concat(['2330','2317','2882']);
 const row={Price:'10',Open:'10',High:'11',Low:'9',Volume:'100',SMA5:'10'};
 const payload=Object.fromEntries(codes.map(c=>[c,{StockName:c,[key]:{...row}}]));payload['2330'][key].Source='TWSE_MI_INDEX';
 put(p[0],payload);put(p[2],{date,stat:'OK',tables:[{fields:['證券代號','成交金額'],data:codes.map((c,i)=>[c,String(100000-i)])}]});put(p[3],'code,name\n'+codes.map(c=>c+',測試').join('\n'));
 const build=()=>m.buildReport({root:dir,date,now:new Date('2026-12-25T04:00:00Z'),rowIds:['P0-09']}).rows[0];
 assert.equal(build().status,'PARTIAL');
 const receipt={date,source:'TWSE_MI_INDEX',quality:{pass:true},twse_row_sha256:{'2330':crypto.createHash('sha256').update(JSON.stringify(payload['2330'][key])).digest('hex')}};
 put(p[4],receipt);const result=build();assert.equal(result.status,'PASS');assert.equal(result.fallback_count,1);assert.ok(result.evidence.includes(p[4]));
 receipt.twse_row_sha256['2330']='f'.repeat(64);put(p[4],receipt);assert.equal(build().status,'PARTIAL');
});

test('00406A Pocket same-date backup remains partial, links actual backup, issuer takes precedence',t=>{
 const {dir,put}=fixture(t),p=require('../scripts/lib/pocket_00406a_positions'),c=require('../scripts/lib/ctbc_00406a_acceptance');
 const date='20261230',n='2026-12-30T18:18:22Z';
 const payload={Title:p.TITLES,Data:[[date,'202701TX','臺股期貨','10','10','口'],[date,'TX1A72027','臺指選擇權第一週週三到期契約買權','-2','-20','口'],[date,'C_NTD','CASH','8','8000000','元'],[date,'M_NTD','MARGIN','6','6000000','元'],[date,'2330','台積電','20','1000','股']]};
 const a=p.normalize(payload,date,{capture_kind:'user_supplied_response',observed_at:n,retrieved_at:n});
 const build=()=>m.buildReport({root:dir,date,now:new Date('2026-12-31T04:00:00Z'),rowIds:['X-10']}).rows[0];
 assert.equal(build().status,'MISSING');put(p.snapshotPath(date),a);
 const b=build();assert.equal(b.status,'PARTIAL');assert.equal(b.data_file.path,p.snapshotPath(date));assert.match(b.reason,/使用者提供 API 回應/);assert.match(b.reason,/台指期多單 10 口、賣出買權 20 口/);assert.ok(m.readPathsFor(date,{years:{'2026':[]}},v=>v).includes(p.snapshotPath(date)));
 put(p.snapshotPath(date),{...a,short_call_contracts:99});assert.equal(build().status,'FAILED');
 // This monitor test also runs in the Pages sparse checkout. Keep it self-contained.
 const full={schema_version:1,etf_code:'00406A',date,source_status:'issuer_api_verified',source_url:'https://www.ctbcinvestments.com.tw/API/etf/ETFHoldingWeight',retrieved_at:n,assets_twd:100000000,units:10000000,nav_twd:10,cash_twd:8000000,cash_pct:8,margin_twd:6000000,payables_twd:-1000,futures:[{code:'TX',contract_month:'202701',signed_contracts:10,reported_weight_pct:40,settlement_price:20000,signed_notional_twd:40000000}],options:[{code:'TX1',contract_month:'202701',option_type:'C',signed_contracts:-20,reported_weight_pct:-2,strike:null,execution_premium:null,exact_expiry_date:null}],short_call_contracts:20,long_futures_contracts:10,futures_reported_weight_pct:40,options_reported_weight_pct:-2};
 put(c.snapshotPath(date),full);
 assert.equal(build().status,'PASS');assert.equal(build().data_file.path,c.snapshotPath(date));
});


test('current source labels retain historical Fubon names on both desktop and mobile archived reports',()=>{
 const h=fs.readFileSync(path.join(__dirname,'../public/daily-data-monitor.html'),'utf8');
 const labels=JSON.parse(h.match(/const CURRENT_SOURCE_LABELS=Object\.freeze\((\{[^\n]+\})\);/)[1]);
 for(const [id,label] of Object.entries(labels)){
  assert.equal(m.CORE.find(x=>x[0]===id)[2],label);
  assert.match(label,/（原富邦.+）$/);
 }
 assert.equal(Object.keys(labels).length,5);
 const labelOf=new Function('r','const CURRENT_SOURCE_LABELS='+JSON.stringify(labels)+';'+h.match(/function displayLabel\(r\)\{[^\n]+\}/)[0]+'; return displayLabel(r);');
 assert.equal(labelOf({id:'P0-05',label:'富邦券商分點'}),labels['P0-05']);
 assert.equal(labelOf({id:'P0-01',label:'TWSE MI_INDEX'}),'TWSE MI_INDEX');
 assert.match(h,/rowHtml\(r\).*esc\(displayLabel\(r\)\)/);
 assert.match(h,/cardHtml\(r\).*esc\(displayLabel\(r\)\)/);
 assert.match(h,/displayLabel\(r\)\+' '\+r\.id/);
});
test('daily recovery dispatches and retries no longer select Fubon network crawlers',()=>{
 const read=f=>fs.readFileSync(path.join(__dirname,'../',f),'utf8');
 const retry=read('.github/workflows/retry-sma.yml');assert.doesNotMatch(retry,/run:\s*node scripts\/retry_sma_failed\.js/);assert.match(retry,/run_sma_main_source_round\.js/);
 assert.match(retry,/git add data_twse_sma_fallback\//);
 assert.equal(require('../scripts/dispatch_market_environment_recovery').buildRequest('sma','20261231').workflow,'crawl-sma.yml');
 assert.doesNotMatch(read('.github/workflows/backfill-market-environment.yml'),/backfill-fubon-sma-range\.yml/);
 for(const f of ['crawl-fubon-broker-details.yml','crawl-fubon-brokers-trade.yml','crawl-institutional.yml','crawl-rankings.yml','crawl-sma.yml','retry-institutional.yml']){
  const content=read('.github/workflows/'+f);assert.doesNotMatch(content.split('\n')[0],/富邦|Fubon/);assert.match(content,/^  schedule:/m);
 }
});
