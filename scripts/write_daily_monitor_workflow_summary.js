#!/usr/bin/env node
'use strict';
const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
const {buildReport,validDate,MARK}=require('./build_daily_data_monitor');
const ROOT=path.resolve(__dirname,'..');
const clean=s=>String(s??'').replace(/[\r\n|]/g,' ').replace(/[<>]/g,'').slice(0,500);
const dependency={ 'P2-02':['P2-01'],'P2-03':['P2-01'],'P2-06':['P2-05'],'P2-07':['P2-05','P2-06'] };
function expand(ids){return [...new Set(ids.flatMap(id=>[...(dependency[id]||[]),id]))];}
function normalizeDates(value){return [...new Set(String(value||'').split(/[\s,]+/).map(x=>x.replace(/[-/]/g,'')).filter(validDate))].sort();}
function trackedAndClean(root,paths,run=spawnSync){
 if(!paths.length)return false;
 const args=['-C',root];
 const diff=run('git',[...args,'diff','--quiet','HEAD','--',...paths],{encoding:'utf8',timeout:15000});
 if(diff.status!==0)return false;
 const untracked=run('git',[...args,'ls-files','--others','--exclude-standard','--',...paths],{encoding:'utf8',timeout:15000});
 if(untracked.status!==0||String(untracked.stdout).trim())return false;
 return paths.every(p=>run('git',[...args,'cat-file','-e','HEAD:'+p],{encoding:'utf8',timeout:10000}).status===0);
}
function summary({dates,ids,jobStatus,skipReason='',root=ROOT,build=buildReport,tracked=trackedAndClean,now=new Date(),allowNonTrading=false}){
 const lines=['## 資料驗收｜獨立於 Action 結果','','- 本 Job 執行狀態：**'+clean(jobStatus||'unknown')+'**','- 驗收目標：'+(dates.length?dates.join('、'):'無已確認的目標日期')];
 if(skipReason)lines.push('- 本輪流程原因：'+clean(skipReason));
 if(!dates.length){lines.push('- 🟡 **未驗收**：本輪尚未解析出目標日期、無需執行或上游未就緒；不能以執行成功認定今日已完成。');return lines.join('\n')+'\n';}
 for(const date of dates){
  const report=build({date,root,now,rowIds:expand(ids),allowNonTrading});
  lines.push('','### '+date,'| 資料 | 驗收結果 | 實際資料日 | 筆數 | 原因 |','|---|---|---|---|---|');
  for(const r of report.rows.filter(x=>ids.includes(x.id))){
   const verified=r.status==='PASS'&&tracked(root,r.proof_paths||r.evidence||[]);
   const label=r.status==='PASS'&&!verified?'尚未確認已 Commit':MARK[r.status]||r.status;
   const icon=verified?'🟢':r.status==='FAILED'||r.status==='MISSING'?'🔴':r.status==='NA'?'⚪':'🟡';
   const reason=verified&&/already|complete|exist/i.test(skipReason)?'當日資料已完整，跳過重抓；'+r.reason:r.status==='PASS'&&!verified?'本輪資料內容通過，但未確認工作區與 HEAD 一致。'+r.reason:r.reason;
   lines.push('| '+clean(r.label)+' | '+icon+' '+clean(label)+' | '+clean(r.actual_date||'—')+' | '+clean(r.valid_count??'—')+' / '+clean(r.expected_count??'—')+' | '+clean(reason)+' |');
  }
 }
 lines.push('','- 上表為本輪可取得的資料檢查與本機 committed HEAD 證據；是否已同步 main、最終驗收及實際 Pages 上線，請另看每日資料監控中心。','- 未到發布時間、合法休市、已完成而跳過重抓，均不新增爬取或判定為流程錯誤。');
 return lines.join('\n')+'\n';
}
function main(){const ids=String(process.env.MONITOR_ROW_IDS||'').split(',').filter(Boolean),dates=normalizeDates(process.env.MONITOR_TARGET_DATES),text=summary({dates,ids,jobStatus:process.env.MONITOR_JOB_STATUS,skipReason:process.env.MONITOR_SKIP_REASON,allowNonTrading:process.env.MONITOR_US_SOURCE==='true'});console.log(text);if(process.env.GITHUB_STEP_SUMMARY)fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,text,'utf8');}
if(require.main===module){try{main()}catch(e){const text='## 資料驗收｜未驗證\n\n- 摘要檢查未完成；不代表資料成功。'+clean(e.message)+'\n';console.log(text);if(process.env.GITHUB_STEP_SUMMARY)fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,text,'utf8');}}
module.exports={summary,normalizeDates,trackedAndClean,expand};
