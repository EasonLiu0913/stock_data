'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..');
const source=path.join(root,'data_finra/margin_statistics');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function choose(records,cutoff){
 return records.filter(x=>x.row.historical_backfill===false&&Number.isFinite(Date.parse(x.row.first_seen_at))&&Date.parse(x.row.first_seen_at)<=cutoff&&Number.isFinite(Date.parse(x.row.observed_at))&&Date.parse(x.row.observed_at)<=cutoff&&Number.isFinite(x.row.debit_usd_million)&&x.row.debit_usd_million>0&&/^\d{4}-(0[1-9]|1[0-2])$/.test(x.row.reference_month)&&Date.parse(x.row.observed_at)>=Date.parse(x.row.first_seen_at)&&Date.parse(x.row.reference_month+'-01T00:00:00Z')<=cutoff).sort((a,b)=>b.row.reference_month.localeCompare(a.row.reference_month)||Date.parse(b.row.observed_at)-Date.parse(a.row.observed_at))[0]||null;
}
function classify(y){return !Number.isFinite(y)?'unknown':y<0?'contraction':y<=20?'ordinary_expansion':y<=30?'elevated_expansion':y<=40?'high_expansion':'extreme_expansion'}
function readRecords(){
 const out=[];
 if(!fs.existsSync(source))return out;
 for(const f of fs.readdirSync(source).filter(x=>/^\d{4}-\d{2}\.json$/.test(x))){
 const month=f.slice(0,-5),rev=path.join(source,'revisions',month);
 // A mutable canonical row is not sufficient evidence if revisions exist.
 if(fs.existsSync(rev)){
 for(const name of fs.readdirSync(rev).filter(x=>x.endsWith('.json'))){const file=path.join(rev,name),b=fs.readFileSync(file),row=JSON.parse(b);if(row.reference_month===month&&row.observed_at)out.push({row,file,sha256:hash(b)})}
 }else{
 // Initial canonical records have no independent version receipt. Accept only when
 // the crawler's first-seen timestamp is also demonstrably the immutable Git version.
 // Until such a receipt exists, fail closed rather than assume historical availability.
 }
 }
 return out;
}
function build({forecast,base,cutoff,records,now}){
 const iso=forecast.slice(0,4)+'-'+forecast.slice(4,6)+'-'+forecast.slice(6,8);
 const open=Date.parse(iso+'T09:00:00+08:00');
 const boundary=Math.min(Date.parse(cutoff),open,Date.parse(now));
 if(!Number.isFinite(boundary))throw Error('Invalid information cutoff');
 const selected=choose(records,boundary);
 const result={schema_version:1,mode:'SHADOW_ONLY',production_score_effect:false,capture_kind:Date.parse(now)<=open&&Date.parse(cutoff)<=open?'PREOPEN_OBSERVATION':'HISTORICAL_RECONSTRUCTION',forecast_date:forecast,base_trade_date:base,information_cutoff:new Date(boundary).toISOString(),generated_at:now,status:selected?'AVAILABLE':'UNAVAILABLE',reason:selected?null:'NO_IMMUTABLE_FINRA_VERSION_AVAILABLE_AT_CUTOFF',risk_band:'unknown',source:null,metrics:null};
 if(selected){const r=selected.row;const date=new Date(boundary+8*3600000),[y,m]=r.reference_month.split('-').map(Number);const age=(date.getUTCFullYear()-y)*12+date.getUTCMonth()+1-m;result.status=age>2?'STALE':'AVAILABLE';result.risk_band=classify(r.yoy_pct);result.source={reference_month:r.reference_month,first_seen_at:r.first_seen_at,observed_at:r.observed_at,published_at:r.published_at??null,path:path.relative(root,selected.file),sha256:selected.sha256,age_months:age};result.metrics=Object.fromEntries(['debit_usd_million','mom_pct','yoy_pct','three_month_pct','credit_to_debt_pct'].map(k=>[k,Number.isFinite(r[k])?r[k]:null]))}
 return result;
}
function main(){
 const forecast=process.env.FORECAST_TARGET_DATE,base=process.env.FORECAST_BASE_DATE;
 if(!/^20\d{6}$/.test(forecast||'')||!/^20\d{6}$/.test(base||'')||base>=forecast)throw Error('Invalid forecast/base date');
 const target=path.join(root,'data_market_environment',forecast,'finra-shadow.json');
 if(fs.existsSync(target)){console.log('SKIP existing immutable FINRA shadow',target);return}
 const env=JSON.parse(fs.readFileSync(path.join(root,'data_market_environment',forecast,'market_environment.json'),'utf8'));
 if(env.forecast_date_compact!==forecast||env.base_trade_date_compact!==base)throw Error('Environment date mismatch');
 const result=build({forecast,base,cutoff:env.information_cutoff,records:readRecords(),now:new Date().toISOString()});
 fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,JSON.stringify(result,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(result));
}
if(require.main===module)main();
module.exports={choose,build,classify,readRecords};
