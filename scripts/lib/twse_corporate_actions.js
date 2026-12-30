'use strict';
// Shared acceptance/point-in-time reader. Does not calculate an adjusted close,
// mutate historical returns or grant permission to treat a missing trade as valid.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const WORKFLOW = 'collect-twse-corporate-actions.yml';
const FIRST_DATE = '20261231';
const ROOT_REL = 'data_twse_corporate_actions';
const REGISTRY = ROOT_REL + '/registry.json';
const REQUIRED = Object.freeze(['TWT48U','TWT49U','TWTC9U','TWTCAU','TWTAVU','TWTAUU','TWTB7U','TWTB8U','TWTAWU','STOP']);
const PASS = new Set(['verified','verified_empty']);
const TYPES = new Set(['EX_RIGHT_DIVIDEND','ETF_SPLIT','CAPITAL_REDUCTION','PAR_VALUE_CHANGE','TRADING_HALT','FINANCIAL_DISTRESS_STOP']);
const FULL_DAY = new Set(['ETF_SPLIT','CAPITAL_REDUCTION','PAR_VALUE_CHANGE']);
const DATE = /^20\d{6}$/;
const SHA = /^[a-f0-9]{64}$/;
const dayPath = d => ROOT_REL+'/daily/'+d+'.json';
const iso = d => d.slice(0,4)+'-'+d.slice(4,6)+'-'+d.slice(6,8);
const validDate = d => typeof d === 'string' && DATE.test(d) && Number.isFinite(Date.parse(iso(d)+'T00:00:00Z')) && new Date(iso(d)+'T00:00:00Z').toISOString().slice(0,10)===iso(d);
function timestamp(s) {
  if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(s))return null;
  const t=Date.parse(s);return Number.isFinite(t)?t:null;
}
function taipeiDay(s) {
  const t=timestamp(s);
  return t===null?null:new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(t)).replaceAll('-','');
}
function officialURL(s) {
  try {const u=new URL(s);return u.protocol==='https:'&&(u.hostname==='twse.com.tw'||u.hostname.endsWith('.twse.com.tw'));}catch{return false;}
}
function safeEvidencePath(p) {
  return typeof p==='string'&&p.startsWith(ROOT_REL+'/')&&!p.split('/').includes('..')&&!p.includes('\\')&&/\.json$/.test(p);
}
function validateDailyReceipt(p,d,{root=null}={}) {
  const e=[];const m=p?.latest;
  if(!validDate(d)||p?.schema_version!==1||p?.scope!=='TWSE'||p?.date!==d)e.push('receipt identity mismatch');
  if(m?.schema_version!==1||m?.scope!=='TWSE'||m?.date!==d||taipeiDay(m?.started_at)!==d||taipeiDay(m?.finished_at)!==d||timestamp(m?.finished_at)<timestamp(m?.started_at))e.push('capture date/clock mismatch');
  if(!/^\d+$/.test(String(m?.run_id||''))||!/^\d+$/.test(String(m?.run_attempt||'')))e.push('missing Action run identity');
  if(!m?.capture_id||!/^[0-9A-Za-z-]+$/.test(m.capture_id))e.push('capture identity missing');
  if(p?.registry_path!==REGISTRY||!SHA.test(p?.registry_sha256||'')||!Number.isInteger(p?.event_count)||p.event_count<0)e.push('registry evidence missing');
  if(m?.status!=='verified')e.push('source collection incomplete');
  const ids=m?.required_sources;
  if(!Array.isArray(ids)||ids.length!==REQUIRED.length||new Set(ids).size!==ids.length||REQUIRED.some(x=>!ids.includes(x)))e.push('required source registry mismatch');
  const sources=Array.isArray(m?.sources)?m.sources:[];
  const verified=sources.filter(r=>r?.required===true&&PASS.has(r?.status));
  for(const s of REQUIRED) {
    const matches=sources.filter(r=>r.source_id===s);
    if(matches.length!==1){e.push(s+' receipt missing or duplicate');continue;}
    const r=matches[0],prefix=ROOT_REL+'/observations/'+d+'/'+m?.capture_id+'/';
    if(!r.required||!PASS.has(r.status)||!Number.isInteger(r.row_count)||r.row_count<0||
       (r.status==='verified_empty'&&r.row_count!==0)||(r.status==='verified'&&r.row_count===0)||
       taipeiDay(r.observed_at)!==d||timestamp(r.observed_at)<timestamp(m.started_at)||timestamp(r.observed_at)>timestamp(m.finished_at)||
       !officialURL(r.url)||r.http_status!==200||!SHA.test(r.raw_sha256||'')||
       !safeEvidencePath(r.raw_path)||!r.raw_path.startsWith(prefix))e.push(s+' source evidence invalid');
    if(root&&safeEvidencePath(r.raw_path)&&fs.existsSync(path.join(root,r.raw_path))&&crypto.createHash('sha256').update(fs.readFileSync(path.join(root,r.raw_path))).digest('hex')!==r.raw_sha256)e.push(s+' raw hash mismatch');
  }
  const entries=Array.isArray(p?.captures)?p.captures:[];
  const last=entries.at(-1),expected=ROOT_REL+'/observations/'+d+'/'+m?.capture_id+'/manifest.json';
  if(!last||last.path!==expected||last.status!==m?.status||last.observed_at!==m?.finished_at||last.run_id!==m?.run_id||last.capture_id!==m?.capture_id)e.push('immutable manifest receipt mismatch');
  return {errors:e,verified:verified.length,expected:REQUIRED.length};
}

function readRegistry(root) {
  try{
    const p=JSON.parse(fs.readFileSync(path.join(root,REGISTRY),'utf8'));
    if(p.schema_version!==1||p.scope!=='TWSE'||!Array.isArray(p.events))return null;
    const ids=new Set();
    for(const event of p.events){
      if(!TYPES.has(event.type)||!validDate(event.event_date_reported)||!event.code||event.event_id!==event.type+':'+event.code+':'+event.event_date_reported||ids.has(event.event_id)||!Array.isArray(event.observations))return null;
      ids.add(event.event_id);
    }
    return p;
  }catch{return null;}
}
function validObservation(o,{requireRaw=false}={}) {
  if(!o||(!o.values||typeof o.values!=='object'||Array.isArray(o.values))||!officialURL(o.source_url)||timestamp(o.observed_at)===null||typeof o.stage!=='string'||typeof o.source_id!=='string')return false;
  if(!PASS.has(o.source_status)&&o.source_status!=='verified_public_fields')return false;
  if(requireRaw&&(!safeEvidencePath(o.evidence_path)||!SHA.test(o.evidence_sha256||'')))return false;
  return true;
}
function observationsAt(event,asOf,{requireRaw=false}={}) {
  // A later backfill, even one with a date on the official announcement, is not
  // proof that this pipeline had that evidence before a historical signal.
  const cutoff=asOf instanceof Date?asOf.getTime():timestamp(asOf);
  if(cutoff===null||!Number.isFinite(cutoff))return [];
  const latest=new Map();
  for(const o of event?.observations||[]){
    if(!validObservation(o,{requireRaw})||timestamp(o.observed_at)>cutoff)continue;
    const k=o.source_id+'|'+o.stage,old=latest.get(k);
    if(!old||timestamp(old.observed_at)<=timestamp(o.observed_at))latest.set(k,o);
  }
  return [...latest.values()];
}
function eventsAt(registry,code,date,{asOf,requireRaw=false}={}) {
  if(!validDate(date)||!asOf||!registry)return [];
  return (registry.events||[]).filter(e=>e.code===String(code)&&e.event_date_reported===date)
    .map(e=>({...e,observations:observationsAt(e,asOf,{requireRaw})})).filter(e=>e.observations.length);
}
function verifiedFullDaySuspension(registry,code,date,asOf=new Date()) {
  if(!validDate(date)||!registry)return null;
  const codeStr=String(code);
  const candidates=[];
  for(const e of registry.events||[]){
    if(e.code!==codeStr||!FULL_DAY.has(e.type))continue;
    // No intraday halt, undated distress stop, or guessed API reference-price
    // difference can suppress a retry. Only explicit full-day intervals.
    const o=observationsAt(e,asOf,{requireRaw:true});
    const hasResult=o.some(x=>x.stage==='reference_announced'&&x.values.resumption_date===e.event_date_reported&&Number.isFinite(x.values.reference_price)&&x.values.reference_price>0);
    // A prior-day preview alone can be cancelled or rescheduled. For a live
    // full-day suppression require same-target-date preview or corroborated
    // official result; original explicit filing details remain independently usable.
    const complete=o.filter(x=>(x.stage==='official_schedule_detail'||x.stage==='preview'&&(taipeiDay(x.observed_at)===date||hasResult))&&validDate(x.values.suspension_start)&&validDate(x.values.resumption_date)&&x.values.suspension_start<x.values.resumption_date);
    if(!complete.some(x=>x.values.suspension_start<=date&&date<x.values.resumption_date))continue;
    const intervals=new Set(complete.map(x=>x.values.suspension_start+'|'+x.values.resumption_date));
    if(intervals.size!==1)return null;
    const match=complete[0],start=match.values.suspension_start,resume=match.values.resumption_date;
    if(o.some(x=>x.values.suspension_start&&x.values.suspension_start!==start||x.values.resumption_date&&x.values.resumption_date!==resume))return null;
    const last=new Date(iso(resume)+'T00:00:00Z');last.setUTCDate(last.getUTCDate()-1);
    candidates.push({event_id:e.event_id,startDate:start,endDate:last.toISOString().slice(0,10).replaceAll('-',''),source:match.source_url,
                     evidence_path:match.evidence_path,evidence_sha256:match.evidence_sha256,observed_at:match.observed_at,
                     reason:'TWSE 官方公司行動完全停牌區間（恢復交易日不含）'});
  }
  if(candidates.length!==1)return null;
  return candidates[0];
}
function summarizeBacktestExposure(root,dates,codes) {
  const registry=readRegistry(root);
  // Pure retrospective coverage report, not a signal filter and not a claim of
  // original availability; no adjustment is introduced into baseline P&L.
  if(!registry)return {status:'unavailable',source_path:REGISTRY,usage:'retrospective_context_only',baseline_unchanged:true};
  const sessions=new Set(dates),universe=new Set(codes.map(String)),types={},stockDays=new Set(),beforeOpen=new Set();
  let total=0,latest=null;
  for(const e of registry.events){
    if(!sessions.has(e.event_date_reported)||!universe.has(e.code))continue;
    const observed=e.observations.filter(x=>validObservation(x));
    if(!observed.length)continue;
    total++;types[e.type]=(types[e.type]||0)+1;
    const key=e.code+'|'+e.event_date_reported;
    stockDays.add(key);
    if(observationsAt(e,iso(e.event_date_reported)+'T09:00:00+08:00').length)beforeOpen.add(key);
    for(const o of observed) if(!latest||timestamp(o.observed_at)>timestamp(latest))latest=o.observed_at;
  }
  return {status:'available',source_path:REGISTRY,usage:'retrospective_context_only',baseline_unchanged:true,
          events_on_included_sessions:total,affected_stock_sessions:stockDays.size,by_type:types,
          affected_stock_sessions_observed_before_open:beforeOpen.size,latest_evidence_observed_at:latest,
          retrospective_archive_start:'20251001',requested_sessions_before_retrospective_archive:[...sessions].filter(d=>d<'20251001').length,
          qualification:'Event evidence is not proof of complete historical coverage. Observed-before-open subset uses actual observation timestamps, never historical event dates or reconstructed publication times.'};
}
module.exports={WORKFLOW,FIRST_DATE,ROOT_REL,REGISTRY,REQUIRED,dayPath,validateDailyReceipt,readRegistry,validDate,officialURL,observationsAt,eventsAt,verifiedFullDaySuspension,summarizeBacktestExposure};
