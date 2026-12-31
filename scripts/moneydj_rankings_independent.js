'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {setTimeout:delay}=require('node:timers/promises');
const money=require('./crawl_moneydj_rankings'),twse=require('./build_twse_ranking');
const ROOT=path.resolve(__dirname,'..');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const read=(root,p)=>fs.readFileSync(path.join(root,p));
const json=(root,p)=>JSON.parse(read(root,p));
const put=(root,p,b)=>{const f=path.join(root,p);fs.mkdirSync(path.dirname(f),{recursive:true});const tmp=f+'.tmp-'+process.pid;fs.writeFileSync(tmp,b);fs.renameSync(tmp,f);};
const iso=d=>d.slice(0,4)+'-'+d.slice(4,6)+'-'+d.slice(6);
const isEvening=(p,d)=>Date.parse(p.observed_at)>=Date.parse(iso(d)+'T20:00:00+08:00');
function validated(page,date,calendar){
 assert(money.NAMES.includes(page.name),'unknown item');
 const t=new Date(page.observed_at);assert(Number.isFinite(t.getTime())&&t.toISOString()===page.observed_at,'observation time invalid');
 assert.equal(money.resolveDate(page.raw.date,t,calendar,date),date,'wrong source date');
 const body=money.csvFor(page.name,money.parse(page.raw,page.name,date));return {body,sha256:hash(body)};
}
function officialQuality(root,date){
 const q=twse.inspect(root,date);
 return q.stage==='evening_verified'?q:null;
}
function inspect(root,date,r){
 try{
  assert(r.schema_version===2&&r.source==='MoneyDJ'&&r.date===date&&r.items&&typeof r.items==='object');
  const calendar=json(root,'config/twse_non_trading_days.json'),official=officialQuality(root,date);
  const available=new Set(official?twse.OFFICIAL:[]),verified=new Set(available);
  let moneyCount=0,archived=0;
  for(const [name,item] of Object.entries(r.items)){
   assert.equal(name,item.page.name,'item key mismatch');const v=validated(item.page,date,calendar);assert.equal(item.sha256,v.sha256,'item receipt hash mismatch '+name);archived++;
   if(official&&twse.OFFICIAL.includes(name))continue;
   assert.equal(hash(read(root,'data_fubon/'+twse.filename(date,name))),v.sha256,'canonical CSV hash mismatch '+name);
   available.add(name);moneyCount++;if(isEvening(item.page,date))verified.add(name);
  }
  const stage=verified.size===36?(official?'hybrid_verified':'evening_verified'):available.size===36?'preliminary':'partial';
  return {stage,verified:verified.size,available:available.size,verified_names:[...verified],available_names:[...available],official_count:official?20:0,money_count:moneyCount,money_archived:archived,observed_at:r.observed_at,run_id:r.run_id,official_run_id:official?.run_id||null};
 }catch(e){return {stage:'invalid',error:e.message};}
}
function publishDay(root,date,pages){
 const cal=json(root,'config/twse_non_trading_days.json'),rp=money.receiptPath(date);
 let previous=null;try{previous=json(root,rp);}catch(e){if(e.code!=='ENOENT')throw e;}
 // Retain historical complete v1 snapshots. Only a new independently validated partial date is migrated.
 if(previous?.schema_version===1){const old=money.inspect(root,date);assert(old.stage!=='invalid',old.error);return {date,status:'UNCHANGED',stage:old.stage,verified:old.verified||36};}
 if(previous){const old=inspect(root,date,previous);assert(old.stage!=='invalid',old.error);}
 const items={...(previous?.items||{})},official=officialQuality(root,date);let changed=false;
 for(const page of pages){
   const v=validated(page,date,cal),old=items[page.name];
   if(old&&(old.page.observed_at>=page.observed_at||(isEvening(old.page,date)&&!isEvening(page,date))))continue;
   if(!(official&&twse.OFFICIAL.includes(page.name)))put(root,'data_fubon/'+twse.filename(date,page.name),v.body);
   items[page.name]={page,sha256:v.sha256,run_id:process.env.GITHUB_RUN_ID||null};changed=true;
 }
 if(!changed&&previous)return {date,status:'UNCHANGED',...inspect(root,date,previous)};
 assert(Object.keys(items).length>0,'empty verified items');
 const receipt={schema_version:2,date,source:'MoneyDJ',items,observed_at:Object.values(items).map(i=>i.page.observed_at).sort().at(-1),run_id:process.env.GITHUB_RUN_ID||null};
 const checked=inspect(root,date,receipt);assert(checked.stage!=='invalid',checked.error);put(root,rp,JSON.stringify(receipt,null,2)+'\n');
 return {date,status:'WRITTEN',...checked};
}
async function collect(root,file,target=''){
 const cal=json(root,'config/twse_non_trading_days.json');
 const result={schema_version:2,source:'MoneyDJ',captures:{},errors:[],stopped:false,requested_date:target};
 const checkpoint=()=>{const tmp=file+'.tmp';fs.writeFileSync(tmp,JSON.stringify(result));fs.renameSync(tmp,file);};checkpoint();
 const {chromium}=require('playwright');const browser=await chromium.launch({headless:true});const page=await browser.newPage();
 async function accept(response){
  const status=response?.status();if([401,403,410,429,503].includes(status)){const e=Error('HTTP '+status+'; stopping source');e.stop=true;throw e;}
  assert(status===200,'HTTP rejected: '+status);
  if(/login|captcha|signin/i.test(new URL(page.url()).pathname)){const e=Error('access gate; stopping source');e.stop=true;throw e;}
  await page.locator('#oScrollHead select').waitFor({state:'visible',timeout:20000});
  return money.extract(page);
 }
 try{
  outer:for(const g of money.GROUPS){
   let raw;
   try{raw=await accept(await page.goto(g.base,{waitUntil:'domcontentloaded',timeout:30000}));}
   catch(e){result.errors.push({group:g.prefix,error:e.message});if(e.stop){result.stopped=true;checkpoint();break;}checkpoint();continue;}
   for(const name of g.names){
    try{
     if(String(raw.selected).normalize('NFKC').trim()!==name){
      await delay(1200);
      const [response]=await Promise.all([page.waitForNavigation({waitUntil:'domcontentloaded',timeout:30000}),page.locator('#oScrollHead select').selectOption({label:name})]);
      raw=await accept(response);
     }
     const observed_at=new Date().toISOString(),date=money.resolveDate(raw.date,new Date(observed_at),cal);
     const item={name,observed_at,raw};validated(item,date,cal);
     // A rollover is a new date, never an excuse to discard verified older observations.
     (result.captures[date]??=[]).push(item);console.log('VALIDATED',name,date,50,target&&target!==date?'(other actual date; kept separately)':'');checkpoint();
    }catch(e){result.errors.push({name,error:e.message});console.error('ITEM_NOT_VERIFIED',name,e.message);if(e.stop){result.stopped=true;checkpoint();break outer;}checkpoint();}
   }
   await delay(1200);
  }
 }finally{await browser.close();checkpoint();}
 return result;
}
async function main(){
 const [mode,file,target='']=process.argv.slice(2);assert(file,'missing checkpoint path');
 if(mode==='--crawl'){const r=await collect(ROOT,file,target);console.log('CAPTURED',JSON.stringify(Object.fromEntries(Object.entries(r.captures).map(([d,p])=>[d,p.length]))));return;}
 if(mode==='--publish'){
  const r=JSON.parse(fs.readFileSync(file));assert(r.schema_version===2&&r.source==='MoneyDJ');
  const results=Object.entries(r.captures).sort(([a],[b])=>a.localeCompare(b)).map(([d,p])=>publishDay(ROOT,d,p));
  console.log(JSON.stringify(results));
  if(process.env.GITHUB_OUTPUT){const chosen=results.find(x=>x.date===r.requested_date)||results.at(-1);
   fs.appendFileSync(process.env.GITHUB_OUTPUT,'status='+(chosen?.status||'NO_DATA')+'\ndate='+(chosen?.date||r.requested_date||'')+'\nstage='+(chosen?.stage||'missing')+'\n');}
  return;
 }
 throw Error('invalid mode');
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1;});
module.exports={validated,inspect,publishDay,collect};
