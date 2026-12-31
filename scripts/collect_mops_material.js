'use strict';
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto');
const URL='https://mops.twse.com.tw/mops/#/web/t05sr01_1';
const API='https://openapi.twse.com.tw/v1/opendata/t187ap04_L';
const LICENSE='https://data.gov.tw/dataset/18415';
const normalize=s=>String(s??'').normalize('NFKC').replace(/\s+/g,' ').trim();
const subjectKey=s=>normalize(s).replace(/\s/g,'');
const digest=s=>crypto.createHash('sha256').update(s).digest('hex');
const taipeiDay=(now=new Date())=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).format(now).replaceAll('-','');
function rocDay(value){const m=String(value??'').trim().match(/^(\d{3})\/?(\d{2})\/?(\d{2})$/);if(!m)throw Error('invalid ROC date');const day=String(Number(m[1])+1911)+m[2]+m[3];const d=new Date(day.slice(0,4)+'-'+day.slice(4,6)+'-'+day.slice(6)+'T00:00:00Z');if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10).replaceAll('-','')!==day)throw Error('invalid date');return day}
function published(day,time){const t=String(time).replaceAll(':','');if(!/^\d{4}(?:\d{2})?$/.test(t)||Number(t.slice(0,2))>23||Number(t.slice(2,4))>59||Number(t.slice(4)||0)>59)throw Error('invalid time');return day.slice(0,4)+'-'+day.slice(4,6)+'-'+day.slice(6)+'T'+t.slice(0,2)+':'+t.slice(2,4)+':'+(t.slice(4)||'00')+'+08:00'}
function publishedOpenApi(day,time){const t=String(time??'').trim();if(!/^\d{1,6}$/.test(t))throw Error('invalid OpenAPI time');return published(day,t.padStart(6,'0'))}
function baseKey(r){return digest([r.code,r.published_at.slice(0,16),subjectKey(r.title)].join('|')).slice(0,24)}
function liveRows(raw,day,seen){
 const counts=new Map();
 return raw.map((row,index)=>{const [code,name,when,title]=row.map(normalize);const m=when.match(/^(\d{3}\/\d{2}\/\d{2}) (\d{2}:\d{2})$/);if(!/^\d{4}$/.test(code)||!name||!title||!m||rocDay(m[1])!==day)throw Error('invalid / wrong-date listed row '+index);const record={code,name,title,published_at:published(day,m[2]),precision:'minute',first_seen_at:seen,source:'MOPS',source_url:URL,market:'TWSE',content_kind:'metadata_only',detail_status:'pending'};const key=baseKey(record),ordinal=(counts.get(key)||0)+1;counts.set(key,ordinal);return {...record,id:key+'-'+ordinal,base_key:key,ordinal,index};});
}
function officialRows(raw,today,seen){
 if(!Array.isArray(raw)||!raw.length)return null;
 const previous=taipeiDay(new Date(new Date(today.slice(0,4)+'-'+today.slice(4,6)+'-'+today.slice(6)+'T12:00:00+08:00').getTime()-86400000));
 const rows=raw.map(r=>{const day=rocDay(r['發言日期']);if(rocDay(r['出表日期'])!==today||day!==previous)throw Error('OpenAPI is not verified previous calendar day');const code=normalize(r['公司代號']),name=normalize(r['公司名稱']),title=normalize(r['主旨 ']??r['主旨']),body=String(r['說明']??'').trim();if(!/^\d{4}$/.test(code)||!name||!title||!body)throw Error('invalid OpenAPI record');const out={code,name,title,published_at:publishedOpenApi(day,r['發言時間']),precision:'second',first_seen_at:seen,source:'TWSE OpenAPI',source_url:API,market:'TWSE',content_kind:'open_data_full_text',detail_status:'reconciled',clause:normalize(r['符合條款']),fact_date:r['事實發生日']?rocDay(r['事實發生日']):null,body,license_url:LICENSE};return {...out,base_key:baseKey(out)};});
 return {day:previous,rows};
}
function mergeLive(old,rows,seen,details=new Map()){
 const byId=new Map((old?.records??[]).map(x=>[x.id,x]));
 for(const {index,...r} of rows){const before=byId.get(r.id),detail=details.get(r.id);const next=before?{...r,...before}:r;if(detail)Object.assign(next,detail);byId.set(r.id,next)}
 const records=[...byId.values()].sort((a,b)=>b.published_at.localeCompare(a.published_at)||a.id.localeCompare(b.id));
 const seenIds=new Set(rows.map(r=>r.id));
 const missing=records.filter(r=>!seenIds.has(r.id)&&r.source==='MOPS').map(r=>r.id);
 return {version:1,date:old?.date??taipeiDay(new Date(seen)),checked_at:seen,scope:'TWSE listed company official disclosure',source_url:URL,source_count:rows.length,missing_from_current_list:missing,records,reconciliation:old?.reconciliation??null};
}
function reconcile(old,day,rows,seen){
 const records=(old?.records??[]).map(r=>({...r})),matched=new Set(),ambiguous=[];
 const grouped=new Map();for(const r of rows){if(!grouped.has(r.base_key))grouped.set(r.base_key,[]);grouped.get(r.base_key).push(r)}
 let added=0,verified=0;
 for(const [key,official] of grouped){const live=records.filter(r=>r.base_key===key);for(let i=0;i<official.length;i++){const r=official[i];const exact=live.filter(x=>x.precision==='second'&&x.published_at===r.published_at&&!matched.has(x.id));const only=live.filter(x=>!matched.has(x.id));let match=exact.length===1?exact[0]:(official.length===1&&only.length===1?only[0]:null);if(match){const first=match.first_seen_at;Object.assign(match,r,{id:match.id,first_seen_at:first,open_data_observed_at:seen,source:'MOPS + TWSE OpenAPI'});matched.add(match.id);verified++}else if(live.length){ambiguous.push(key)}else{const id=key+'-api-'+digest(r.published_at+'|'+r.body).slice(0,10);if(!records.some(x=>x.id===id)){records.push({...r,id,open_data_observed_at:seen});added++}}}}
 const unmatched=records.filter(r=>r.source==='MOPS'&&!matched.has(r.id)).map(r=>r.id);
 return {...old,version:1,date:day,checked_at:old?.checked_at??null,scope:'TWSE listed company official disclosure',source_url:URL,source_count:old?.source_count??null,missing_from_current_list:old?.missing_from_current_list??[],records:records.sort((a,b)=>b.published_at.localeCompare(a.published_at)||a.id.localeCompare(b.id)),reconciliation:{checked_at:seen,source_url:API,source_count:rows.length,verified,added,unmatched,ambiguous:[...new Set(ambiguous)],status:unmatched.length||ambiguous.length?'partial':'verified'}};
}
function category(title){if(/資通安全|資安事故|停工|訴訟|違約|停止交易|重大災害|重大損失/.test(title))return '營運風險';if(/澄清|說明.*報導|媒體報導/.test(title))return '澄清報導';if(/庫藏股|買回.*股份|現金增資|減資|公司債|股份交換|股權/.test(title))return '資本與股權';if(/合約|契約|訂單|投資案|取得.*專利|新藥|臨床|授權案|量產/.test(title))return '合約投資／研發';if(/財報|營收|財務報告|盈虧/.test(title))return '財報營收';if(/股利|盈餘分配/.test(title))return '股利';if(/法說會|法人說明會/.test(title))return '法說會';if(/董事|總經理|發言人|主管|人事/.test(title))return '人事／治理';return '其他'}
// Source proof is scoped to the selected listed-company panel, never arbitrary page text.
function validateLiveSnapshot(snapshot,day){
 const {date,market,caption,rows}=snapshot;
 let actualDate=null;try{if(date)actualDate=rocDay(date)}catch{}
 if(market!=='上市公司'||caption!=='上市公司')return {ready:false,reason:'listed market panel not ready',actualDate};
 if(actualDate!==day)return {ready:false,reason:'official date not ready',actualDate};
 if(!Array.isArray(rows)||!rows.length)return {ready:false,reason:'listed table not ready',actualDate};
 const empty=rows.length===1&&rows[0].length===1&&normalize(rows[0][0])==='查無資料';
 if(empty)return {ready:true,kind:'explicit_empty',actualDate,raw:[]};
 const header=rows[0].slice(0,4).map(normalize);
 if(header.join('|')!=='公司代號|公司簡稱|發布時間|主旨')return {ready:false,reason:'listed table header not ready',actualDate};
 const raw=rows.slice(1);
 if(!raw.length)return {ready:false,reason:'no rows or explicit empty marker',actualDate};
 try{liveRows(raw,day,new Date(0).toISOString())}catch{return {ready:false,reason:'invalid or wrong-date listed row',actualDate}}
 return {ready:true,kind:'dated_rows',actualDate,raw};
}
async function readListedSnapshot(page){
 return page.evaluate(()=>{
  const visible=e=>!!e&&e.getClientRects().length>0;
  const active=[...document.querySelectorAll('span[data-action="down"]')].filter(visible);
  const panels=[...document.querySelectorAll('div[data-show="block"]')].filter(e=>visible(e)&&[...e.children].some(c=>c.classList.contains('caption')&&c.innerText.trim()==='上市公司'));
  const panel=panels.length===1?panels[0]:null;
  const caption=panel?.querySelector('.caption')?.innerText.trim()||null;
  const tables=panel?[...panel.querySelectorAll('table')].filter(visible):[];
  const table=tables.length===1?tables[0]:null;
  const date=document.querySelector('#ymd');
  const rows=table?[...table.querySelectorAll('tr')].map(tr=>[...tr.querySelectorAll('td,th')].map(td=>td.innerText.trim())):[];
  return {date:visible(date)?date.innerText.trim():null,market:active.length===1?active[0].innerText.trim():null,caption,rows};
 });
}
async function waitForListedSnapshot(page,day,{timeoutMs=30000,intervalMs=1000}={}){
 const deadline=Date.now()+timeoutMs;let proof,snapshot;
 do{
  snapshot=await readListedSnapshot(page);proof=validateLiveSnapshot(snapshot,day);
  if(proof.ready)return proof;
  if(Date.now()>=deadline)break;
  await new Promise(resolve=>setTimeout(resolve,intervalMs));
 }while(true);
 throw Error('MOPS target '+day+' not verified: '+proof.reason+
   '; official_date='+(proof.actualDate||'unknown')+'; selected_market='+(snapshot.market||'unknown')+
   '; listed_panel='+(snapshot.caption||'unknown')+'; visible_rows='+snapshot.rows.length);
}
async function collectBrowser(day,seen,old,{maxDetails=12}={}){
 const {chromium}=require('playwright');
 const browser=await chromium.launch({headless:true,...(process.env.MOPS_CHROMIUM_PATH?{executablePath:process.env.MOPS_CHROMIUM_PATH}:{})});
 try{
  // MOPS computes its live page date from the browser's local calendar.
  const page=await browser.newPage({timezoneId:'Asia/Taipei'});
  const res=await page.goto(URL,{waitUntil:'domcontentloaded',timeout:45000});
  if(!res||res.status()>=400)throw Error('official page HTTP '+res?.status());
  const listed=page.getByText('上市公司',{exact:true}).filter({visible:true});
  await listed.waitFor({timeout:45000});await listed.click();
  // Wait for the official date, selected tab, and the actual table together.
  const proof=await waitForListedSnapshot(page,day);
  const table=page.locator('div[data-show="block"]:visible').filter({has:page.locator('.caption').filter({hasText:/^上市公司$/})}).locator('table:visible');
  const raw=proof.raw;
  const actualSeen=new Date().toISOString();const rows=liveRows(raw,day,actualSeen);const details=new Map();
  const known=new Map((old?.records??[]).map(x=>[x.id,x]));
  for(const r of rows.filter(x=>!known.has(x.id)||known.get(x.id).detail_status==='pending').slice(0,maxDetails)){
   let popup;
   try{
    // Index in validated DOM table, not a guessed endpoint. Header is not a data row.
    const links=table.locator('tr').filter({has:page.locator('td a')}).nth(r.index).locator('a');
    const [opened]=await Promise.all([page.waitForEvent('popup',{timeout:10000}),links.click({timeout:10000})]);popup=opened;
    await popup.locator('table').waitFor({timeout:10000});
    const fields=await popup.locator('table tr').evaluateAll(trs=>Object.fromEntries(trs.map(tr=>[...tr.querySelectorAll('td,th')].map(td=>td.innerText.trim())).filter(c=>c.length===2)));
    const content=fields['說明'];const time=normalize(fields['發言時間']);
    if(!content||rocDay(fields['發言日期'])!==day||subjectKey(fields['主旨'])!==subjectKey(r.title)||time.slice(0,5)!==r.published_at.slice(11,16)||!(await popup.locator('body').innerText()).includes(r.code))throw Error('detail identity mismatch');
    details.set(r.id,{published_at:published(day,time),precision:'second',sequence:normalize(fields['序號']),clause:normalize(fields['符合條款']),fact_date:rocDay(fields['事實發生日']),body_sha256:digest(content),detail_status:'verified_metadata',detail_checked_at:new Date().toISOString()});
   }catch(e){console.warn('Official detail unavailable; preserve list:',String(e.message).slice(0,140));details.set(r.id,{detail_status:'unverified',detail_checked_at:new Date().toISOString()});break}finally{if(popup)await popup.close()}
   await new Promise(resolve=>setTimeout(resolve,300));
  }
  return {rows,details,seen:actualSeen,source_evidence:{date:proof.actualDate,market:'TWSE',source_url:URL,result:proof.kind,source_count:raw.length}};
 }finally{await browser.close()}
}
function read(file){try{return JSON.parse(fs.readFileSync(file,'utf8'))}catch(e){if(e.code==='ENOENT')return null;throw e}}
function write(file,value){fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file+'.tmp',JSON.stringify(value,null,2)+'\n');fs.renameSync(file+'.tmp',file)}
function meaningful(before,after){return !before||JSON.stringify({...before,checked_at:null})!==JSON.stringify({...after,checked_at:null})}
async function main(){
 const root=path.resolve(__dirname,'..'),dir=path.join(root,'data_mops_material','daily'),pub=path.join(root,'public','market-material-data.json');const day=taipeiDay(),seen=new Date().toISOString();const file=path.join(dir,day+'.json'),old=read(file);
 const collected=await collectBrowser(day,seen,old);if(taipeiDay()!==day)throw Error('crossed Taipei midnight; no misdated writes');
 const today=mergeLive(old,collected.rows,collected.seen,collected.details);
 today.source_evidence=collected.source_evidence;
 let changed=meaningful(old,today),backfill=null;
 if(changed)write(file,today);
 const yesterday=taipeiDay(new Date(Date.now()-86400000)),priorFile=path.join(dir,yesterday+'.json'),prior=read(priorFile);
 if(prior?.reconciliation?.status!=='verified'&&Number(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Taipei',hour:'2-digit',hourCycle:'h23'}).format(new Date()))>=5){
  try{const res=await fetch(API,{signal:AbortSignal.timeout(15000),headers:{Accept:'application/json'}});if(!res.ok)throw Error('OpenAPI HTTP '+res.status);const result=officialRows(await res.json(),day,new Date().toISOString());if(result){const next=reconcile(prior,result.day,result.rows,new Date().toISOString());if(!prior||JSON.stringify({...prior.reconciliation,checked_at:null})!==JSON.stringify({...next.reconciliation,checked_at:null})||prior.records.length!==next.records.length){write(priorFile,next);changed=true}backfill=next.reconciliation}}
  catch(e){console.warn('Previous-day OpenAPI not verified:',String(e.message).slice(0,160))}
 }
 if(changed||!fs.existsSync(pub)){
  const days=fs.readdirSync(dir).filter(f=>/^\d{8}\.json$/.test(f)).sort().reverse().slice(0,7).map(f=>read(path.join(dir,f)));
  write(pub,{version:1,checked_at:collected.seen,date:day,source_url:URL,scope:'TWSE listed company',days:days.map(d=>({date:d.date,checked_at:d.checked_at,source_count:d.source_count,source_evidence:d.source_evidence??null,reconciliation:d.reconciliation,records:d.records.map(({body,...r})=>({...r,category:category(r.title),...(body?{body_available:true}:{})}))}))});
 }
 console.log(JSON.stringify({status:changed?'UPDATED':'UNCHANGED',date:day,checked_at:collected.seen,source_count:collected.rows.length,source_evidence:collected.source_evidence,saved:today.records.length,new_details:collected.details.size,reconciliation:backfill}));
}
module.exports={normalize,subjectKey,rocDay,published,taipeiDay,liveRows,officialRows,mergeLive,reconcile,category,meaningful,validateLiveSnapshot,waitForListedSnapshot,collectBrowser};
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1});
