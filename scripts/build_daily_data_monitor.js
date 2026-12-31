#!/usr/bin/env node
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {execFileSync,spawnSync}=require('node:child_process');
const ctbc=require('./lib/ctbc_00406a_acceptance');
const pocket406=require('./lib/pocket_00406a_positions');
const corp=require('./lib/twse_corporate_actions');
const officialRank=require('./build_twse_ranking');
const moneyRank=require('./crawl_moneydj_rankings');
const ROOT=path.resolve(__dirname,'..');
const ISO=d=>String(d).replace(/^(\d{4})(\d{2})(\d{2})$/,'$1-$2-$3');
const DAY=/^20\d{6}$/;
const norm=v=>{const s=String(v??'');const m=s.match(/^(\d{3})\/(\d{2})\/(\d{2})$/);return m?String(+m[1]+1911)+m[2]+m[3]:s.replace(/[-/]/g,'').slice(0,8);};
const positive=v=>typeof v==='number'&&Number.isFinite(v)&&v>0;
const number=v=>v!==null&&v!==undefined&&String(v).trim()!==''&&Number.isFinite(Number(String(v).replaceAll(',','')));
const same=(v,d)=>norm(v)===d;
const MARK={PASS:'已驗收',PARTIAL:'部分完成',MISSING:'缺少資料',FAILED:'驗證失敗',UNVERIFIED:'尚未驗證',NOT_DUE:'待發布／驗收',BLOCKED:'等候上游',NA:'休市／不適用'};
const CORE=[
 ['P0-01','P0','TWSE 融資融券','crawl-twse-margin-balance.yml'],
 ['P0-02','P0','TWSE 融資維持率','calculate-twse-margin-maintenance.yml'],
 ['P0-03','P0','TPEx 每日行情','crawl-tpex-daily-market-data.yml'],
 ['P0-04','P0','TPEx 融資融券','crawl-tpex-daily-market-data.yml'],
 ['P0-05','P0','國泰券商分點（原富邦券商分點）','crawl-fubon-broker-details.yml'],
 ['P0-06','P0','國泰券商交易（原富邦券商交易）','crawl-fubon-brokers-trade.yml'],
 ['P0-07','P0','TWSE T86 法人資料（原富邦法人資料）','crawl-institutional.yml'],
 ['P0-08','P0','MoneyDJ／TWSE 36項排行（原富邦36項排行）','crawl-rankings.yml'],
 ['P0-09','P0','TWSE 官方價量／SMA（原富邦價量／SMA）','crawl-sma.yml'],
 ['P0-10','P0','TAIFEX 選擇權','crawl-taifex-major-institutional-traders-futures-options.yml'],
 ['P1-01','P1','市場新聞','crawl-market-news.yml'],
 ['P1-02','P1','市場風險快照','crawl-external-market-indicators.yml'],
 ['P1-03','P1','外部市場指標','crawl-external-market-indicators.yml'],
 ['P1-04','P1','VIX 指數','crawl-vix-index.yml'],
 ['P2-01','P2','Market Environment','prepare-market-environment.yml'],
 ['P2-02','P2','股票預測 V1','daily-stock-prediction.yml'],
 ['P2-03','P2','股票預測 V2','daily-stock-prediction.yml'],
 ['P2-04','P2','股票預測覆盤比較','daily-prediction-replay.yml'],
 ['P2-05','P2','AI Facts','analyze-daily-gainers-margin-flow-2200.yml'],
 ['P2-06','P2','AI Analysis','publish-daily-gainers-ai-analysis.yml'],
 ['P2-07','P2','Unified Analysis','publish-daily-gainers-ai-analysis.yml'],
];
const EXTRA=[
 ['X-01','X','TWSE 每日行情／加權','crawl-twse-mi-index.yml'],
 ['X-02','X','TWSE 三大法人 T86','crawl-twse-institutional-investors.yml'],
 ['X-03','X','TAIFEX 外資期貨','crawl-taifex-major-institutional-traders-futures-contracts.yml'],
 ['X-04','X','每日早期起漲訊號','deploy-pages.yml'],
 ['X-05','X','RS 相對強勢 × 跌深','deploy-pages.yml'],
 ['X-06','X','自營商自行買賣','build-dealer-active-dashboard.yml'],
 ['X-07','X','主動式 ETF 資金流向','collect-active-etf-flow.yml'],
 ['X-08','X','跨產業題材雷達','collect-market-theme-radar.yml'],
 ['X-09','X','GitHub Pages 部署','deploy-pages.yml'],
 ['X-10','X','00406A 期貨／選擇權部位',ctbc.WORKFLOW],
 ['X-11','X','TWSE 公司行動事件清冊',corp.WORKFLOW],
];
const rowsDef=[...CORE,...EXTRA];
const dateNow=now=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).format(now).replaceAll('-','');
function addDays(d,n){const t=new Date(ISO(d)+'T00:00:00Z');t.setUTCDate(t.getUTCDate()+n);return t.toISOString().slice(0,10).replaceAll('-','');}
function validDate(d){return DAY.test(d)&&Number.isFinite(Date.parse(ISO(d)+'T00:00:00Z'))&&new Date(ISO(d)+'T00:00:00Z').toISOString().slice(0,10)===ISO(d);}
function calendarStatus(d,calendar){if(!validDate(d))throw Error('Invalid date');const a=calendar?.years?.[d.slice(0,4)];if(!Array.isArray(a))return 'unknown';return a.map(norm).includes(d)||[0,6].includes(new Date(ISO(d)+'T00:00:00Z').getUTCDay())?'holiday':'trading';}
function previousTrade(d,c){for(let i=1;i<=35;i++){const x=addDays(d,-i),s=calendarStatus(x,c);if(s==='unknown')return null;if(s==='trading')return x;}return null;}
function datesToInspect(today,c,count=2){const dates=[today];let d=today;for(let i=0;i<count;i++){d=previousTrade(d,c);if(!d)break;dates.push(d);}return dates;}
const rankNames=d=>['上市主力','上市外資'].flatMap(o=>['買超','賣超'].flatMap(s=>[1,2,3,4,5,10,20,30].map(n=>'fubon_'+d+'_'+o+s+n+'日排行.csv'))).concat(['上市值增排行','上市值縮排行','上市量增排行','上市量縮排行'].map(x=>'fubon_'+d+'_'+x+'.csv'));
function pathsFor(d,us=d){
 const f='data_fubon/fubon_'+d, mid='data_twse_mi_index/'+d+'_twse_mi_index.json', inst='data_twse_institutional_investors/'+d+'_twse_institutional_investors.json', risk='data_market_risk/'+d+'/market_risk_snapshot.json', news='data_market_news/'+d+'/market_news.json', ext='data_external_market/'+us+'/external_market_indicators.json', g='data_daily_gain_over_5/';
 return {
 'P0-01':['data_twse_margin_balance/'+d+'_twse_margin_balance.csv'],
 'P0-02':['data_twse_margin_maintenance/'+d+'_twse_margin_maintenance.json',mid],
 'P0-03':['data_tpex_daily_quotes/'+d+'_tpex_daily_quotes.json'],
 'P0-04':['data_tpex_margin_balance/'+d+'_tpex_margin_balance.json'],
 'P0-05':['data_fubon_broker_details/fubon_'+d+'_券商分點進出明細.json'],
 'P0-06':['data_fubon_brokers_trade/'+d+'/_crawl-status.json','data_fubon_brokers_trade/'+d],
 'P0-07':[f+'_institutional_status.json',f+'_institutional.json','data_fubon/.twse-institutional-receipts/'+d+'.json',...(d==='20261230'?['data_fubon/fubon_20261229_institutional.json','data_fubon/fubon_20261229_institutional_status.json',...['20261223','20261224','20261228','20261229','20261230'].map(x=>'data_twse_institutional_investors/'+x+'_twse_institutional_investors.json'),mid]:[])],
 'P0-08':d>=officialRank.START?[moneyRank.receiptPath(d),officialRank.receiptPath(d),...officialRank.OFFICIAL.map(n=>'data_fubon/'+officialRank.filename(d,n)),...officialRank.MAIN.map(n=>'data_fubon/'+officialRank.filename(d,n))]:['data_fubon/.crawl-rankings-complete/'+d+'.json',...rankNames(d).map(x=>'data_fubon/'+x)],
 'P0-09':[f+'_sma.json',f+'_sma_failedList.json',mid,'data_twse/twse_industry.csv','data_twse_sma_fallback/receipts/'+d+'.json'],
 'P0-10':['data_taifex_major_institutional_traders_futures_options/'+d+'_taifex_major_institutional_traders_futures_options.csv'],
 'P1-01':[news],
 'P1-02':[risk,news,ext],
 'P1-03':[ext],
 'P1-04':['data_vix/'+us+'/vix.json'],
 'P2-01':['data_market_environment/'+d+'/market_environment.json'],
 'P2-02':['data_predictions/'+d+'/manifest.json','data_predictions/'+d],
 'P2-03':['data_predictions_v2/'+d+'/manifest.json','data_predictions_v2/'+d],
 'P2-04':['data_prediction_comparisons/'+d+'/comparison.json'],
 'P2-05':[g+'analysis-facts/'+d+'.json',g+d+'.json',g+'verification/official-numeric/'+d+'.json'],
 'P2-06':[g+'analysis-ai/'+d+'.json',g+'analysis-facts/'+d+'.json',g+'analysis-news/'+d+'.json','research_pending/daily-gainers-ai/'+d+'.json'],
 'P2-07':[g+'analysis/'+d+'.json',g+'market-summary/'+d+'.json',g+d+'.json',g+'analysis-news/'+d+'.json'],
 'X-01':[mid], 'X-02':[inst],
 'X-03':['data_taifex_major_institutional_traders_futures_contracts/'+d+'_taifex_major_institutional_traders_futures_contracts.json'],
 'X-04':['public/early-rise-data.json'], 'X-05':['public/rs-deep-pullback-data.json'],
 'X-06':['public/dealer-active-dashboard-data.json'], 'X-07':['data_active_etf_flow/'+d+'.json'],
 'X-08':['data_theme_radar/daily/'+d+'.json'], 'X-09':[], 'X-10':[ctbc.snapshotPath(d),pocket406.snapshotPath(d)], 'X-11':[corp.dayPath(d)]
 };
}
function readCalendar(root=ROOT){return JSON.parse(fs.readFileSync(path.join(root,'config/twse_non_trading_days.json'),'utf8'));}
function readPathsFor(d,cal,usAt){const days=[d,previousTrade(d,cal)].filter(Boolean);const paths=new Set(['config/twse_non_trading_days.json','config/broker_branches.json','config/broker_names.json','config/daily-gainers-ai-contract.json','data_twse/twse_industry.csv','data_twse/twse_industry_Stock.json']);for(const date of days){for(const p of Object.values(pathsFor(date,usAt(date))).flat())if(!p.startsWith('public/'))paths.add(p);if(date>=officialRank.START&&calendarStatus(date,cal)==='trading'){const window=officialRank.daysFor(date,cal);for(const d of window)paths.add('data_fubon/.twse-ranking-inputs/T86/'+d);for(const d of window.slice(-2))paths.add('data_fubon/.twse-ranking-inputs/MI_INDEX/'+d);}for(const name of ['foreign_investors','investment_trust','dealers'])paths.add('data_twse_'+name+'/'+date+'_twse_'+name+'.json');}return [...paths].sort();}
function nextSchedule(workflow,root,now){
 const f=path.join(root,'.github/workflows',workflow);if(!fs.existsSync(f))return null;
 const cron=[...fs.readFileSync(f,'utf8').matchAll(/^\s*-\s*cron:\s*['"]([^'"]+)['"]/gm)].map(x=>x[1]);if(!cron.length)return null;
 function field(raw,min,max){const s=new Set();for(const part of raw.split(',')){const [r,stepRaw]=part.split('/'),step=Number(stepRaw||1);if(!Number.isInteger(step)||step<1)throw Error('cron');let lo,hi;if(r==='*'){lo=min;hi=max;}else if(r.includes('-'))[lo,hi]=r.split('-').map(Number);else lo=hi=Number(r);if(!Number.isInteger(lo)||!Number.isInteger(hi)||lo<min||hi>max||lo>hi)throw Error('cron');for(let v=lo;v<=hi;v+=step)s.add(v);}return s;}
 let best=Infinity;for(const expression of cron){try{const parts=expression.trim().split(/\s+/);if(parts.length!==5)continue;const [m,h,d,mo,w]=parts.map((x,i)=>field(x,[0,0,1,1,0][i],[59,23,31,12,7][i]));for(let i=0;i<=8;i++){const day=new Date(now);day.setUTCHours(0,0,0,0);day.setUTCDate(day.getUTCDate()+i);const dom=d.has(day.getUTCDate()),dow=w.has(day.getUTCDay())||(day.getUTCDay()===0&&w.has(7)),ok=parts[2]==='*'?(parts[4]==='*'||dow):parts[4]==='*'?dom:dom||dow;if(!ok||!mo.has(day.getUTCMonth()+1))continue;for(const hr of h)for(const min of m){const t=day.getTime()+hr*3600000+min*60000;if(t>now.getTime()&&t<best)best=t;}}}catch{/* unsupported cron remains unknown */}}
 return Number.isFinite(best)?new Date(best).toISOString():null;
}
function stats(rows){const counts={};for(const group of ['P0','P1','P2','X']){const set=rows.filter(x=>x.group===group);counts[group]={pass:set.filter(x=>x.status==='PASS').length,total:set.length,applicable:set.filter(x=>x.status!=='NA').length,not_due:set.filter(x=>x.status==='NOT_DUE').length};}const required=rows.filter(x=>x.group!=='X');return {...counts,core:{pass:required.filter(x=>x.status==='PASS').length,total:required.length,applicable:required.filter(x=>x.status!=='NA').length,not_due:required.filter(x=>x.status==='NOT_DUE').length}};}
function finalDecision(report){const r=report.rows.filter(x=>(x.group!=='X'||['X-01','X-02','X-03'].includes(x.id))&&x.status!=='NA');return r.length===0?'NOT_APPLICABLE':r.every(x=>x.status==='PASS')?'PASS':'NOT_COMPLETE';}
function prefixDate(d){return ISO(d).replaceAll('-','/');}
function buildReport({date,now=new Date(),root=ROOT,mode='progress',outSite=null,runs={},sourceCommit='',validators=null,rowIds=null,allowNonTrading=false}){
 const calendar=readCalendar(root),dayStatus=calendarStatus(date,calendar),today=dateNow(now),base=previousTrade(date,calendar);
 const lib=validators?.market||require('./market_environment_lib'),us=lib.usMarketTradingDayAtOrBefore(date);
 const files=pathsFor(date,us),results=[],cache=new Map(),due=Date.parse(ISO(addDays(date,1))+'T09:31:00+08:00'),before=now.getTime()<due;
 const local=p=>path.join(root,p),exists=p=>{try{return fs.statSync(local(p)).size>0;}catch{return false;}};
 function data(p){if(!cache.has(p))cache.set(p,JSON.parse(fs.readFileSync(local(p),'utf8')));return cache.get(p);}
 const read=p=>fs.readFileSync(local(p),'utf8');
 function countRows(p){const t=data(p).tables?.filter(x=>x.data?.length>0)||[];return t.reduce((n,x)=>n+x.data.length,0);}
 const good=(reason,actual=date,valid=null,expected=null,extra={})=>({status:'PASS',reason,actual_date:actual,valid_count:valid,expected_count:expected,...extra});
 const bad=(reason,actual=null,valid=null,expected=null,status='PARTIAL',extra={})=>({status,reason,actual_date:actual,valid_count:valid,expected_count:expected,...extra});
 const unavailable=(reason,actual=null)=>bad(reason,actual,null,null,before?'NOT_DUE':'MISSING');
 const check=(ok,yes,no,actual=date,valid=null,expected=null,extra={})=>ok?good(yes,actual,valid,expected,extra):bad(no,actual,valid,expected,'PARTIAL',extra);
 function run(script,args){if(validators?.run)return validators.run(script,args);const env={...process.env};delete env.GITHUB_OUTPUT;delete env.GITHUB_STEP_SUMMARY;const r=spawnSync(process.execPath,[path.join(root,'scripts',script),...args],{cwd:root,encoding:'utf8',timeout:120000,maxBuffer:4*1024*1024,env});return {ok:r.status===0,reason:String(r.stderr||r.stdout||r.error?.message||'validator failed').split('\n').filter(Boolean).slice(-2).join(' ').slice(0,360)};}
 function hashFile(p){return crypto.createHash('sha256').update(fs.readFileSync(local(p))).digest('hex');}
 const safeDate=(v)=>validDate(norm(v))?norm(v):null;
 function sameFileDates(t){return t.every(x=>!x.date||same(x.date,date));}
 function sameCodes(a,b){if(!Array.isArray(a)||!Array.isArray(b))return false;const x=a.map(r=>String(r.code)).sort(),y=b.map(r=>String(r.code)).sort();return new Set(x).size===x.length&&JSON.stringify(x)===JSON.stringify(y);}
 function primary(id){
  const p=files[id][0];
  if(id==='X-11'&&date<corp.FIRST_DATE)return bad('尚未啟用公司行動事件清冊每日驗收（歷史回補不冒充當日執行）',null,null,null,'NA');
  if(id==='X-10'&&date<ctbc.FIRST_DATE)return bad('尚未啟用 00406A 衍生品每日爬蟲',null,null,null,'NA');
  if(id==='X-10'&&!exists(p)&&exists(files[id][1])){
   const a=data(files[id][1]),errors=pocket406.validateSnapshot(a,date);
   if(errors.length)return bad('Pocket 備援資料未通過：'+errors.join('；'),safeDate(a?.date),null,null,'FAILED');
   const capture=a.capture_kind==='user_supplied_response'?'使用者提供 API 回應':'自動 guest API';
   return bad('Pocket 同日部位已核對（'+capture+'）；台指期多單 '+a.long_futures_contracts+' 口、賣出買權 '+a.short_call_contracts+' 口；未揭露基金 NAV、資產與結算價，尚非完整中信驗收',date,a.futures.length+a.options.length,null,'PARTIAL',{source:'Pocket',capture_kind:a.capture_kind});
  }
  if(id==='P2-06'&&!exists(p)){
   const facts=results.find(x=>x.id==='P2-05');
   if(facts?.status!=='PASS')return bad('等待 P2-05 Facts／S01 官方數值驗收',null,null,null,'BLOCKED');
   if(!exists(files[id][2]))return unavailable('等待 ChatGPT 同日新聞題材研究：'+files[id][2]);
   if(!exists(files[id][3]))return unavailable('等待 ChatGPT AI 撰寫候選：'+files[id][3]);
   const pending=data(files[id][3]),factsFile=files[id][1],newsFile=files[id][2];
   if((pending.source_facts_sha256||pending.source_news_sha256)&&(!exists(factsFile)||pending.source_facts_sha256!==hashFile(factsFile)||pending.source_news_sha256!==hashFile(newsFile)))return bad('AI 候選輸入已變更；等待依新版 Facts／新聞重新撰寫',null,null,null,'BLOCKED');
   return bad('已有 AI 候選資料，等待正式驗證與發布',null,null,null,'BLOCKED');
  }
  if(id==='P2-07'&&!exists(p)&&results.find(x=>x.id==='P2-06')?.status!=='PASS')return bad('等待 P2-06 AI Analysis 正式驗收',null,null,null,'BLOCKED');
  if(id==='P0-08'&&date>=officialRank.START){
   const money=moneyRank.inspect(root,date);
   if(money.stage==='invalid')return bad('MoneyDJ 36 項收據或 CSV SHA 驗證失敗：'+money.error,date,0,36,'FAILED');
   if(money.stage==='preliminary')return bad('排行初版已驗證，待20:00後重新取得',date,money.available??36,36,'PARTIAL',{source:'MoneyDJ',evidence_run_id:money.run_id});
   if(money.stage==='hybrid_verified')return good('MoneyDJ 主力與 TWSE 官方排行合計 36/36，各項日期及來源驗證通過',date,36,36,{source:'MoneyDJ/TWSE',evidence_run_id:money.run_id,official_run_id:money.official_run_id});
   if(money.stage==='partial')return bad('獨立排行已保存 '+money.available+'/36，最終驗收 '+money.verified+'/36',date,money.verified,36,'PARTIAL',{source:'MoneyDJ/TWSE',evidence_run_id:money.run_id,official_verified_count:money.official_count});
   if(money.stage==='evening_verified')return good('MoneyDJ 36/36 晚版收據及 CSV SHA 驗證通過',date,36,36,{source:'MoneyDJ',evidence_run_id:money.run_id});
   const r=officialRank.inspect(root,date);
   const note='；等待 MoneyDJ 36 項正式收據';
   if(r.stage==='missing')return unavailable('尚無 TWSE 20 項排行驗收收據'+note);
   if(r.stage==='invalid')return bad('TWSE 排行／來源 SHA 驗證失敗：'+r.error,date,0,36,'FAILED');
   if(r.stage==='preliminary')return bad('TWSE 20項初版已重算，等待20:00後重新取得最終版'+note,date,0,36,'PARTIAL',{source:'TWSE',official_preliminary_count:20,main_existing_count:r.main});
   return bad('TWSE 官方20/20 已於20:00後重新取得並驗收'+note,date,20,36,'PARTIAL',{source:'TWSE',official_verified_count:20,main_existing_count:r.main,evidence_run_id:r.run_id});
  }
  if(p&&!exists(p)&&!['X-04','X-05','X-06','X-09'].includes(id)){const other=files[id].slice(1).some(exists);return other&&['P0-06','P0-07','P0-08','P2-05','P2-07'].includes(id)?bad('部分輸出存在，但目標驗收證據尚缺：'+p,null,null,null,'UNVERIFIED'):unavailable('目標資料或驗收狀態檔尚未存在：'+p);}
  switch(id){
   case 'P0-01': {const n=require('./crawl_twse_margin_balance').validateCsv(read(p));return check(n>0,'官方 CSV 格式驗證通過；日期由正式檔名與爬蟲契約界定','CSV 無有效資料',date,n,null);}
   case 'P0-02': {const a=data(p),q=a.dataQuality||{},n=q.includedCount,missing=q.unresolvedIncludedPriceCount;return check(same(a.date,date)&&['COMPLETE','ACCEPTABLE_PARTIAL'].includes(q.valuationStatus)&&positive(a.denominator)&&Number.isFinite(a.usableMaintenanceRatio)&&q.coverage>=.95&&(q.valuationStatus==='COMPLETE'||q.rankingVerified===true&&q.importantCoverage>=.98&&q.coreMissing?.length===0),'既有維持率品質閘門通過：'+q.valuationStatus+(q.ratioKind==='LOWER_BOUND'?'（估計下限，非精確值）':''),'日期或正式維持率品質未通過',safeDate(a.date),Number.isFinite(n)&&Number.isFinite(missing)?n-missing:null,n??null,{coverage_pct:Number.isFinite(q.coverage)?q.coverage*100:null});}
   case 'P0-03': case 'P0-04': {const a=data(p),t=(a.tables||[]).filter(x=>Array.isArray(x.data)&&x.data.length),n=countRows(p);return check(same(a.date,date)&&a.stat==='ok'&&t.length>0&&sameFileDates(t)&&t.every(x=>Array.isArray(x.fields)&&x.fields.length>=5&&x.data.every(r=>Array.isArray(r)&&r.length===x.fields.length&&String(r[0]??'').trim()!=='')&&new Set(x.data.map(r=>r[0])).size===x.data.length/1)&&n>0,'日期、表頭、欄位數及股票代號唯一性檢查通過','日期、表格或代號驗證未通過',safeDate(a.date),n,null);}
   case 'P0-05': {const a=data(p),err=require('./crawl_fubon_broker_date_isolated').validateCompletePayload(a,ISO(date)),n=a.successfulStockCount||0,total=a.stockUniverse?.expectedStockCount;return check(!err.length,'正式分點 Validator 通過；實際 '+n+'，合法無資料 '+(a.unavailableStockCount||0),'分點資料不完整：'+err.join('；'),safeDate(a.date),n+(a.unavailableStockCount||0),total??null,{observed_count:n});}
   case 'P0-06': {const a=data(p),v=run('check_fubon_brokers_trade.js',[date]);return check(same(a.date,date)&&a.complete===true&&a.completedCount===a.expectedCount&&positive(a.expectedCount)&&a.failedCount===0&&a.pendingRetryCount===0&&v.ok,'正式券商交易 Validator 通過（含合法無交易）'+(a.sourceProvider==='cathay'?'；國泰日期／分點／金額及逐檔 SHA 已驗證':'')+'','券商交易驗收未通過：'+v.reason,safeDate(a.date),a.completedCount??null,a.expectedCount??null);}
   case 'P0-07': {const a=data(p);if(!exists(files[id][1]))return unavailable('法人狀態檔存在但行情資料缺失');const b=data(files[id][1]),roc=String(+date.slice(0,4)-1911)+'/'+date.slice(4,6)+'/'+date.slice(6),valid=Object.values(b).filter(x=>['ForeignInvestors','InvestmentTrust','Dealers','DailyTotal'].every(k=>number(x?.[k]?.[roc]))).length;let fallback=null;const dailySource=require('./build_twse_institutional_daily');if(a.source===dailySource.SOURCE){fallback=dailySource.verifyDailyReceipt(root,date);if(fallback.universe_count!==valid)throw Error('Institutional daily coverage mismatch');}else if(date==='20261230'&&(a.source==='TWSE_T86_MI_INDEX_COMPATIBILITY_RECOVERY'||exists('data_fubon/.twse-institutional-receipts/20261230.json'))){fallback=require('./recover_twse_institutional_20261230').verify(root);if(fallback.universe_count!==valid)throw Error('Institutional fallback coverage mismatch');}return check(same(a.date,date)&&a.status==='ready'&&a.valid_count===valid&&a.completion_rate>=98&&Object.values(a.quality_flags||{}).length>0&&Object.values(a.quality_flags).every(x=>x===true),fallback?'TWSE T86 官方來源：'+fallback.direct_count+' 檔有法人數據、'+fallback.omitted_no_institution_rows.length+' 檔無法人交易列、'+(fallback.suspended_no_trade_codes||[]).length+' 檔正式停牌；來源 SHA 與日期驗證通過':'正式 reconcile 狀態 ready，並核對實際當日法人欄位','法人日期、動態母體或品質閘門未通過',safeDate(a.date),valid,a.universe_count??null,fallback?{source:fallback.source,evidence_run_id:fallback.run_id}:{});}
   case 'P0-08': {const a=data(p),names=rankNames(date),have=files[id].slice(1).filter(x=>exists(x)&&read(x).trim().split(/\r?\n/).length>1).length;return check(same(a.source_date,date)&&a.expected_file_count===36&&JSON.stringify([...a.expected_files||[]].sort())===JSON.stringify(names.sort())&&have===36,'36/36 排行資料及當日完成收據核對通過','排行完成收據或 CSV 不完整',safeDate(a.source_date),have,36);}
   case 'P0-09': {if(!exists(files[id][2])||!exists(files[id][3]))return bad('等待 TWSE 同日排名與股票母體，不能僅憑 SMA 檔案認定完成',date,null,null,'BLOCKED');const a=data(p),codes=require('./sma_incremental_plan').stockCodes(read(files[id][3])),q=require('./verify_market_environment').evaluateStockUniverse({date,codes,data:a,market:data(files[id][2])});const key=prefixDate(date),fallbackRows=Object.entries(a).filter(([,v])=>v?.[key]?.Source==='TWSE_MI_INDEX');let sourceDescription='富邦價量／SMA';if(fallbackRows.length){const rp=files[id][4],receipt=exists(rp)?data(rp):null;const provenance=receipt?.date===date&&receipt?.source==='TWSE_MI_INDEX'&&receipt?.quality?.pass===true&&fallbackRows.every(([code,v])=>receipt.twse_row_sha256?.[code]===crypto.createHash('sha256').update(JSON.stringify(v[key])).digest('hex'));if(!provenance)return bad('TWSE 備援均線已存在，等待來源收據與逐檔雜湊驗證',date,q.valid,q.total,'PARTIAL');sourceDescription='TWSE 官方來源 '+fallbackRows.length+' 檔'+(fallbackRows.length===Object.keys(a).length?'':'；其餘為歷史既有來源，成交量口徑分開');}return check(q.pass,'正式 SMA 品質閘門通過（95%／核心與重要股）；'+sourceDescription,'SMA 品質閘門未通過：'+(q.reason||'覆蓋率不足'),date,q.valid,q.total,{coverage_pct:q.coverage*100,core_missing:q.core_missing?.slice(0,20)||[],missing_codes:q.missing?.slice(0,20)||[],source:fallbackRows.length?'TWSE_MI_INDEX':'Fubon',fallback_count:fallbackRows.length,note:'現行母體重驗，不等同歷史 PIT 母體證明'});}
   case 'P0-10': {const a=read(p).replace(/^\uFEFF/,'').trim().split(/\r?\n/),head=a[0]?.split(',')||[],b=a.slice(1).map(x=>x.split(','));return check(head[0]==='日期'&&head[1]==='身份別'&&head.length>=20&&b.length===3&&new Set(b.map(x=>x[1])).size===3&&b.every(x=>x.length===head.length&&same(x[0],date)&&x.slice(2).every(number)), '三類法人日期、欄位與數字驗證通過','選擇權三類法人日期或格式不合格',safeDate(b[0]?.[0]),b.length,3);}
   case 'P1-01': {const a=data(p),articles=a.articles||[],ids=new Set(articles.map(x=>x.id)),valid=articles.filter(x=>x.id&&x.title&&/^https?:\/\//.test(x.link||'')&&Number.isFinite(Date.parse(x.published_at))&&Date.parse(x.published_at)<=Date.parse(a.generated_at)).length;return check(same(a.collection_date,date)&&a.article_count===articles.length&&articles.length===ids.size&&valid===articles.length&&articles.length>0&&Number(a.trusted_article_count)>0,'資料日期、文章時間、來源與筆數檢查通過','市場新聞日期、時間戳或筆數需確認',safeDate(a.collection_date),valid,articles.length);}
   case 'P1-02': {const a=data(p);if(!exists(files[id][1])||!exists(files[id][2]))return bad('等待新聞／外部指標 FINAL',safeDate(a.date),null,null,'BLOCKED');const n=data(files[id][1]),e=data(files[id][2]),v=lib.primaryExternalValidation(e,us);return check(same(a.date,date)&&a.source_files?.news===files[id][1]&&a.source_files?.external_market===files[id][2]&&same(n.collection_date,date)&&a.news?.article_count===n.article_count&&Number.isFinite(a.market_risk_score)&&a.market_risk_score>=0&&a.market_risk_score<=100&&v.exact&&Date.parse(a.generated_at)>=Math.max(Date.parse(n.generated_at),Date.parse(e.generated_at)),'風險快照與新聞／外部 FINAL 同步','風險快照未定稿或上游不一致',safeDate(a.date));}
   case 'P1-03': {const a=data(p),v=lib.primaryExternalValidation(a,us);return check(v.exact&&a.snapshot_status?.is_final===true&&a.indicators?.filter(x=>lib.PRIMARY_IDS.includes(x.id)).every(x=>[x.open,x.high,x.low,x.close].every(positive)&&x.high>=Math.max(x.open,x.close)&&x.low<=Math.min(x.open,x.close)),'主要指標 '+v.primary_indicator_agreement+' 同美股交易日 FINAL','外部指標未 FINAL／日期不一致',safeDate(v.actual_date),Number(v.primary_indicator_agreement?.split('/')[0]),lib.PRIMARY_IDS.length);}
   case 'P1-04': {const a=data(p);return check(same(a.market_date,us)&&same(a.date,us)&&[a.open,a.high,a.low,a.close].every(positive)&&a.high>=Math.max(a.open,a.close)&&a.low<=Math.min(a.open,a.close),'美股應有交易日 '+us+' 的 VIX OHLC 合格','VIX 日期或價格不完整',safeDate(a.market_date));}
   case 'P2-01': {const a=data(p);if(!base)return bad('前一交易日曆未確認',safeDate(a.forecast_date),null,null,'UNVERIFIED');const v=run('verify_market_environment.js',['--forecast-date',date,'--base-date',base,'--scope','environment']);const beforeCutoff=Date.parse(a.generated_at)<=Date.parse(ISO(date)+'T09:00:00+08:00');return check(v.ok&&beforeCutoff&&!a.historical_reconstruction,'正式 Market Environment Validator＋盤前原始時間通過',v.ok?'非盤前原始產出；需獨立 PIT 證據':v.reason,safeDate(a.forecast_date),null,null);}
   case 'P2-02': case 'P2-03': {const a=data(p),dir=files[id][1],codeFiles=fs.readdirSync(local(dir)).filter(x=>/^\d{4}[A-Z]?\d*\.json$/.test(x)),ready=''+a.prediction_input_lineage?.prediction_data_readiness;const r=exists(ready)?data(ready):null,envPath='data_market_environment/'+date+'/market_environment.json';const env=exists(envPath)?data(envPath):null;const count=codeFiles.length,goodFiles=codeFiles.every(x=>exists(dir+'/'+x));let pass=same(a.forecast_date,date)&&same(a.base_trade_date,base)&&a.prediction_mode==='prospective'&&Date.parse(a.generated_at)<=Date.parse(ISO(date)+'T09:00:00+08:00')&&a.generated_reports===count&&count>0&&a.total_stocks===count+(a.withheld_missing_base_price||0)&&goodFiles&&r?.ready===true&&r.stale_fallback_allowed===false&&same(r.forecast_date,date)&&same(r.base_trade_date,base)&&Object.values(r.sources||{}).filter(x=>x.required).length>=6&&Object.values(r.sources||{}).filter(x=>x.required).every(x=>same(x.actual_date,base)&&x.status==='fresh')&&env?.snapshot_hash===a.market_environment?.snapshot_hash;return check(pass,'原始盤前 manifest、資料 readiness、環境雜湊及報告數一致','原始決策、報告數或 readiness 尚未一致；延遲重播需另有 PIT 證據',safeDate(a.forecast_date),count,a.generated_reports??null);}
   case 'P2-04': {const a=data(p),n=a.shared_prediction_count,common=a.accuracy_comparison?.common_sample_count;return check(same(a.forecast_date,date)&&a.status==='accuracy_available_common_sample'&&positive(n)&&positive(common)&&common<=n&&a.paired_evaluation?.common_evaluable_count===common,'覆盤與共同有效樣本一致','覆盤日期或共同樣本驗收未通過',safeDate(a.forecast_date),common??null,n??null);}
   case 'P2-05': {const a=data(p),list=exists(files[id][1])?data(files[id][1]):null,receipt=exists(files[id][2])?data(files[id][2]):null;const shape=same(a.target_date,date)&&a.stock_count===a.stocks?.length&&sameCodes(a.stocks,list?.stocks)&&a.source_completeness?.status==='complete'&&a.source_completeness.required_source_count===6&&a.source_completeness.complete_source_count===6&&a.source_completeness.missing_sources?.length===0;const src=receipt?.source_sha256||{},keys=['facts','list','current_sma','previous_sma','margin','broker_details','mi_index','foreign','investment_trust','dealer'];const expected=require('./lib/daily_gainers_pipeline_paths').expectedPaths(date,base);const hashes=keys.every(k=>{const x=src[k];return x&&x.path===expected[k]&&exists(x.path)&&hashFile(x.path)===x.sha256;});return check(shape&&same(receipt?.target_date,date)&&receipt?.status==='PASS'&&receipt?.stock_count===a.stock_count&&receipt?.failed_count===0&&hashes,'Facts 6/6、股票清單及 S01 官方驗收收據 SHA256 相符',!shape?'Facts 來源未齊全或股票清單不符':!receipt?'Facts 6/6；等待 S01 官方數值驗收收據':'Facts 已存在；S01 日期、狀態或來源 SHA256 不符',safeDate(a.target_date),a.source_completeness?.complete_source_count??null,6,{evidence_run_id:shape&&hashes&&receipt?.status==='PASS'&&receipt?.failed_count===0?receipt?.workflow?.run_id:null});}
   case 'P2-06': {const a=data(p),facts=exists(files[id][1])?data(files[id][1]):null,prior=results.find(x=>x.id==='P2-05');if(prior?.status!=='PASS')return bad('等待 Facts 正式驗收；AI 檔案存在不代表 FINAL',safeDate(a.target_date),a.stock_count??null,facts?.stock_count??null,'BLOCKED');const v=run('validate_daily_gainers_ai_analysis.js',[date,p]);const shaMatches=(!a.source_facts_sha256&&!a.source_news_sha256)||(exists(files[id][2])&&a.source_facts_sha256===hashFile(files[id][1])&&a.source_news_sha256===hashFile(files[id][2]));return check(same(a.target_date,date)&&sameCodes(a.analyses,facts?.stocks)&&a.stock_count===a.analyses?.length&&shaMatches&&v.ok,'正式 AI Validator 與 Facts 股票清單一致','AI Validator 未通過：'+v.reason,safeDate(a.target_date),a.stock_count??null,facts?.stock_count??null);}
   case 'P2-07': {const a=data(p),prior=results.find(x=>x.id==='P2-06');if(prior?.status!=='PASS')return bad('等待 AI Analysis 正式驗收',safeDate(a.target_date),a.stock_count??null,null,'BLOCKED');if(!exists(files[id][1]))return unavailable('市場摘要尚未產出');const s=data(files[id][1]),v=run('validate_daily_gainers_market_summary.js',['--date',date]),c=run('daily_gainers_ai_contract_cli.js',['assert-published',p]);const sha=s.source_lineage?.analysis?.sha256;return check(same(a.target_date,date)&&a.generation_mode==='ai_verified'&&s.status==='final'&&s.coverage?.overall==='complete'&&sha===hashFile(p)&&v.ok&&c.ok,'Unified AI verified、FINAL 市場摘要、validator 與來源 SHA 相符','Unified／市場摘要尚未正式驗收：'+v.reason,safeDate(a.target_date),a.stock_count??null,s.coverage?.raw_stock_count??null);}
   case 'X-01': case 'X-02': {const a=data(p),tables=Array.isArray(a.tables)?a.tables:[],r=(tables.flatMap(x=>x.data||[])).length||a.data?.length||0;return check(same(a.date,date)&&r>0,'官方日期及非空資料通過（摘要檢查）','官方行情／法人日期或資料未確認',safeDate(a.date),r,null);}
   case 'X-03': {const a=data(p);return check(same(a.date,date)&&Boolean(a.summary||a.data),'期貨來源日期與結構通過（摘要檢查）','期貨來源日期或結構不符',safeDate(a.date));}
   case 'X-04': case 'X-05': case 'X-06': {const actual=outSite?path.join(outSite,p):local(p);if(!fs.existsSync(actual))return unavailable('尚無網頁資料');const a=JSON.parse(fs.readFileSync(actual,'utf8')),d=safeDate(a.price_date||a.trading_date||a.latest_date||a.dates?.at(-1));if(!outSite)return bad('只有 repo 種子，不能證明實際網站已部署',d,null,null,'UNVERIFIED');if(d!==date)return bad('本次 Pages 候選資料日期尚未同步或非所選日',d,null,null,'BLOCKED');return check(a.status==='ready'&&Array.isArray(a.stocks),'本次 Pages 候選資料已重算；實際上線由部署 Run 單獨確認','候選資料未 ready',d,a.stocks?.length??null,null);}
   case 'X-07': {const a=data(p);return check(same(a.date,date)&&Array.isArray(a.funds)&&a.funds.length>=20&&['00981A','00406A','00403A'].every(c=>a.funds.some(f=>f.code===c))&&Object.keys(a.foreign||{}).length>=800,'ETF 官方資金流向快照通過；持股補充可部分缺失','ETF 快照覆蓋不足',safeDate(a.date),a.funds?.length??null,null);}
   case 'X-08': {const a=data(p);return check(same(a.date,date)&&Array.isArray(a.health)&&a.health.some(x=>['ok','no_recent_items'].includes(x.status))&&Array.isArray(a.observations),'來源健康檢查通過（部分來源狀態另揭露）','題材雷達尚未有有效來源',safeDate(a.date),a.health?.filter(h=>['ok','no_recent_items'].includes(h.status)).length??null,a.health?.length??null);}
   case 'X-10': {const a=data(p),errors=ctbc.validateSnapshot(a,date);return errors.length?bad('中信投信資料驗證未通過：'+errors.join('；'),safeDate(a?.date),null,null,'FAILED'):good('中信投信同日部位核對通過；台指期多單 '+a.long_futures_contracts+' 口、賣出買權 '+a.short_call_contracts+' 口（不含未揭露履約價／權利金）',date,a.futures.length+a.options.length);}
   case 'X-11': {const a=data(p),v=corp.validateDailyReceipt(a,date,{root});return v.errors.length?bad('來源驗收未完整：'+v.errors.join('；'),safeDate(a?.date),v.verified,v.expected,'PARTIAL'):good('當日 TWSE 十項官方預告／結果來源核對；有效空結果另列；個別明細待補 '+(a.latest.detail_pending_count??'未提供')+'；歷史公告原始時間未知不補寫',date,v.verified,v.expected);}
   case 'X-09': {return bad('部署不是單一交易日資料；個別資料的來源與實際產出 Action 另列',null,null,null,'UNVERIFIED');}
  }
  return bad('尚未配置內容驗證',null,null,null,'UNVERIFIED');
 }
 for(const [id,group,label,workflow] of rowsDef){
  if(rowIds&&!rowIds.includes(id))continue;
  let result;if(dayStatus==='unknown')result=bad('官方交易日曆未涵蓋此年份',null,null,null,'UNVERIFIED');else if(dayStatus==='holiday'&&!allowNonTrading&&id!=='X-08'&&id!=='X-09'&&id!=='X-11')result=bad('TWSE 非交易日',null,null,null,'NA');else if(date>today)result=bad('尚未到目標日期',null,null,null,'NOT_DUE');else{try{result=primary(id);}catch(e){result=bad('讀取／格式驗證失敗：'+String(e.message||e).slice(0,240),null,null,null,'FAILED');}}
  if(result.status==='PASS'&&['P2-02','P2-03'].includes(id)&&results.find(x=>x.id==='P2-01')?.status!=='PASS')result={...result,status:'BLOCKED',reason:'預測報告已存在，等待 Market Environment 正式驗收'};
  const evidence=(files[id]||[]).filter(p=>exists(p)).slice(0,5);
  // P0-07's first path is only a status receipt; link the actual institutional data.
  const primaryPath=id==='P0-07'?files[id][1]:id==='X-10'&&!exists(files[id][0])&&exists(files[id][1])?files[id][1]:files[id]?.[0];let data_file=null;
  if(primaryPath&&exists(primaryPath)&&!['X-04','X-05','X-06','X-09'].includes(id)){
   let blob_sha=null;try{blob_sha=execFileSync('git',['rev-parse','HEAD:'+primaryPath],{cwd:root,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();if(!/^[a-f0-9]{40}$/.test(blob_sha))blob_sha=null;}catch{}
   data_file={path:primaryPath,blob_sha};
  }
  results.push({id,group,label,workflow,expected_date:['P1-03','P1-04'].includes(id)?us:date,actual_date:null,valid_count:null,expected_count:null,...result,status_label:MARK[result.status]||result.status,evidence,data_file,...(rowIds?{proof_paths:(files[id]||[]).filter(p=>exists(p))}:{}),latest_run:runs[workflow]||null,next_scheduled_at:nextSchedule(workflow,root,now),retry_hint:group==='P2'?'依上游完整與既有下游排程':'依既有排程；GitHub 實際執行可能延遲'});
 }
 const report={schema_version:1,date,day_status:dayStatus,mode,checked_at:now.toISOString(),source_commit:sourceCommit||null,base_trade_date:base,us_expected_date:us,deadline: new Date(due).toISOString(),rows:results,counts:stats(results),status:'',note:'本次驗收為截至檢查時間的 repo 內容；歷史重驗不代表原日期當時已可取得。Run 狀態與資料驗收獨立。'};
 report.status=finalDecision(report);return report;
}
function buildIndex(out,calendar){const dates={};for(const name of fs.readdirSync(out).sort()){const m=name.match(/^(progress|final)_(20\d{6})\.json$/);if(!m)continue;const p=JSON.parse(fs.readFileSync(path.join(out,name),'utf8'));if(p.date!==m[2]||p.mode!==m[1]||p.schema_version!==1)throw Error('Monitor archive identity mismatch: '+name);dates[m[2]]??={date:m[2],day_status:p.day_status};dates[m[2]][m[1]]={file:name,checked_at:p.checked_at,status:p.status,pass:p.counts.core.pass,total:p.counts.core.total};}return {schema_version:1,dates:Object.values(dates).sort((a,b)=>b.date.localeCompare(a.date)),calendar:calendar.years,generated_at:new Date().toISOString(),row_definitions:rowsDef.map(([id,group,label,workflow])=>({id,group,label,workflow}))};}
function writeReport(out,report,calendar){fs.mkdirSync(out,{recursive:true});const file=path.join(out,report.mode+'_'+report.date+'.json');if(report.mode==='final'&&report.evidence_fingerprint&&fs.existsSync(file)){const old=JSON.parse(fs.readFileSync(file,'utf8'));if(old.evidence_fingerprint===report.evidence_fingerprint&&old.status===report.status)return false;}fs.writeFileSync(file,JSON.stringify(report,null,2)+'\n');fs.writeFileSync(path.join(out,'index.json'),JSON.stringify(buildIndex(out,calendar),null,2)+'\n');return true;}
function fingerprintFinal(report){const proof={};for(const p of [...new Set([...Object.values(pathsFor(report.date,report.us_expected_date)).flat(),...report.rows.flatMap(r=>r.evidence||[])])].sort()){try{proof[p]=execFileSync('git',['rev-parse','HEAD:'+p],{cwd:ROOT,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();}catch{proof[p]=null;}}const rows=report.rows.map(({id,status,actual_date,expected_date,valid_count,expected_count,reason,coverage_pct,evidence_run_id})=>({id,status,actual_date,expected_date,valid_count,expected_count,reason,coverage_pct,evidence_run_id}));return crypto.createHash('sha256').update(JSON.stringify({rows,proof})).digest('hex');}
async function getRuns(){const result={},repo=process.env.GITHUB_REPOSITORY;if(!repo)return result;try{for(let page=1;page<=3;page++){const url='https://api.github.com/repos/'+repo+'/actions/runs?branch=main&per_page=100&page='+page;const r=await fetch(url,{headers:{Accept:'application/vnd.github+json','User-Agent':'stock-data-monitor'},signal:AbortSignal.timeout(12000)});if(!r.ok)break;const json=await r.json();for(const run of json.workflow_runs||[]){const key=String(run.path||'').split('/').at(-1)?.split('@')[0];if(!key||result[key])continue;result[key]={id:run.id,status:run.status,conclusion:run.conclusion,created_at:run.created_at,updated_at:run.updated_at,head_sha:run.head_sha};}if(!json.workflow_runs?.length||rowsDef.every(x=>result[x[3]]))break;}}catch{console.warn('Monitor: Actions metadata unavailable; no inferred status.');}return result;}
function arg(args,name,fallback=''){const i=args.indexOf(name);return i<0?fallback:args[i+1];}
async function main(args=process.argv.slice(2)){const mode=arg(args,'--mode','progress'),now=new Date(arg(args,'--now',new Date().toISOString())),calendar=readCalendar(),today=dateNow(now),date=arg(args,'--date',''),history=Number(arg(args,'--history-sessions','0')),dates=date?(history>0?datesToInspect(date,calendar,history):[date]):datesToInspect(arg(args,'--anchor-date',today),calendar,2),lib=require('./market_environment_lib');if(!Number.isInteger(history)||history<0||history>10||history&&!date)throw Error('history-sessions must be 0..10 with explicit date');if(!['progress','final'].includes(mode)||dates.some(d=>!validDate(d)||d>today))throw Error('Invalid monitor date or mode');if(args.includes('--plan')){const set=new Set();for(const d of dates)for(const p of readPathsFor(d,calendar,lib.usMarketTradingDayAtOrBefore))set.add(p);for(const p of set){console.log('/'+p+(p.match(/\/20\d{6}$/)?'/':''));}return;}const out=path.resolve(arg(args,'--out','public/data/daily-monitor')),sourceCommit=execFileSync('git',['rev-parse','HEAD'],{cwd:ROOT,encoding:'utf8'}).trim(),runs=await getRuns(),site=arg(args,'--site','');const earlier=new Map();for(const d of [...dates].sort()){const rowMode=history>0&&d!==date?'progress':mode;const report=buildReport({date:d,now,mode:rowMode,sourceCommit,runs,outSite:site?path.resolve(site):null});for(const row of report.rows){row.last_verified_date=row.status==='PASS'?row.actual_date:earlier.get(row.id)||null;if(row.status==='PASS'&&row.actual_date)earlier.set(row.id,row.actual_date);}if(rowMode==='final')report.evidence_fingerprint=fingerprintFinal(report);const changed=writeReport(out,report,calendar);console.log(JSON.stringify({date:d,mode:rowMode,status:report.status,counts:report.counts,changed}));if(rowMode==='final'&&report.status==='NOT_COMPLETE')process.exitCode=2;}}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={CORE,EXTRA,MARK,calendarStatus,previousTrade,datesToInspect,pathsFor,readPathsFor,stats,finalDecision,buildReport,buildIndex,writeReport,validDate,dateNow,nextSchedule};



