'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {setTimeout:delay}=require('node:timers/promises');
const twse=require('./build_twse_ranking');
const ROOT=path.resolve(__dirname,'..'), START='20261230', HOST='https://www.moneydj.com';
const PERIODS=[1,2,3,4,5,10,20,30];
const GROUPS=[
 {base:HOST+'/z/zg/zg_F_0_1.djhtm',prefix:'上市主力買超',kind:'main',side:1},
 {base:HOST+'/Z/ZG/ZG_FA.djhtm',prefix:'上市主力賣超',kind:'main',side:-1},
 {base:HOST+'/Z/ZG/ZG_D.djhtm',prefix:'上市外資買超',kind:'foreign',side:1},
 {base:HOST+'/Z/ZG/ZG_DA.djhtm',prefix:'上市外資賣超',kind:'foreign',side:-1},
 ...[['B','量增',1],['BA','量縮',-1],['C','值增',1],['CA','值縮',-1]].map(([slug,name,side])=>({base:HOST+'/Z/ZG/ZG_'+slug+'.djhtm',prefix:'上市'+name,kind:name[0]==='量'?'volume':'value',side}))
].map(g=>({...g,names:['main','foreign'].includes(g.kind)?PERIODS.map(n=>g.prefix+n+'日排行'):[g.prefix+'排行']}));
const NAMES=GROUPS.flatMap(g=>g.names);
const receiptPath=d=>'data_fubon/.moneydj-ranking-receipts/'+d+'.json';
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const norm=x=>String(x??'').normalize('NFKC').replace(/\s+/gu,' ').trim();
const iso=d=>d.slice(0,4)+'-'+d.slice(4,6)+'-'+d.slice(6);
const taipei=now=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).format(now).replaceAll('-','');
const read=(root,p)=>fs.readFileSync(path.join(root,p));
const json=(root,p)=>JSON.parse(read(root,p));
const validDate=d=>/^20\d{6}$/.test(d)&&Number.isFinite(Date.parse(iso(d)))&&new Date(iso(d)).toISOString().slice(0,10)===iso(d);
const groupFor=name=>GROUPS.find(g=>g.names.includes(name));
function latestDates(now,calendar){
 let d=new Date(iso(taipei(now))+'T00:00:00Z'), out=[];
 for(let i=0;i<35&&out.length<2;i++,d.setUTCDate(d.getUTCDate()-1)){
   const s=d.toISOString().slice(0,10).replaceAll('-',''),holidays=calendar.years[s.slice(0,4)];
   assert(Array.isArray(holidays),'missing trading calendar '+s);
   if(![0,6].includes(d.getUTCDay())&&!holidays.includes(s))out.push(s);
 }
 assert.equal(out.length,2);return out;
}
function resolveDate(label,now,calendar,target=''){
 const match=norm(label).match(/^日期:\s*(?:(20\d{2})\/)?(\d{1,2})\/(\d{1,2})$/);
 assert(match,'missing/invalid source date');
 const mmdd=match[2].padStart(2,'0')+match[3].padStart(2,'0');
 const candidates=latestDates(now,calendar).filter(d=>d.slice(4)===mmdd&&(!match[1]||d.startsWith(match[1])));
 assert.equal(candidates.length,1,'source date outside latest two trading dates');
 const date=candidates[0]; assert(date>=START,'historical data protected');
 if(target)assert.equal(date,target,'source date differs from target');
 return date;
}
function numeric(x,integer=false){
 const s=norm(x).replace(/\s/g,'');
 assert((integer?/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)$/:/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/).test(s),'invalid numeric '+s);
 const v=Number(s.replaceAll(',',''));assert(Number.isFinite(v)&&(!integer||Number.isSafeInteger(v)),'unsafe numeric');
 return v===0?0:v;
}
const fmt=n=>n.toLocaleString('en-US',{maximumFractionDigits:0});
const quote=x=>{x=String(x);return /[",\r\n]/.test(x)?'"'+x.replaceAll('"','""')+'"':x;};
function parse(raw,name,date){
 const g=groupFor(name);assert(g,'unknown ranking');
 assert.equal(norm(raw.selected),name,'wrong selected option');
 assert.equal(norm(raw.date).replace(/^日期:\s*/, '').split('/').slice(-2).map(n=>n.padStart(2,'0')).join(''),date.slice(4),'wrong day');
 const u=new URL(raw.url);assert.equal(u.origin,HOST);assert(!u.search&&!u.hash,'unexpected URL parameters');
 const basePath=new URL(g.base).pathname.toLowerCase();
 const baseSlug=basePath.match(/zg_([a-z]+)(?:_0_1)?\.djhtm$/)[1];
 assert(new RegExp('^/z/zg/zg_'+baseSlug+'(?:_0_(?:1|2|3|4|5|10|20|30))?\\.djhtm$','i').test(u.pathname),'wrong source path');
 const h=raw.headers.map(norm);assert.deepEqual(h.slice(0,5),['名次','股票名稱','收盤價','漲跌','漲跌幅']);
 const index=(re)=>{const a=h.map((x,i)=>re.test(x)?i:-1).filter(i=>i>=0);assert.equal(a.length,1,'missing/ambiguous column '+re);return a[0];};
 let buy,sell,net;
 if(g.kind==='main'||g.kind==='foreign'){
   const period=Number(name.match(/(\d+)日排行$/)[1]),p=period===1?'(?:1日)?':period+'日';
   buy=index(new RegExp('^'+p+'買進張數$'));sell=index(new RegExp('^'+p+'賣出張數$'));net=index(new RegExp('^'+p+'買賣超張數$'));
 }else if(g.kind==='volume'){buy=index(/^成交量$/);sell=index(/^昨日量$/);net=index(/^量(?:增|縮|增減)額$/);}
 else{buy=index(/^成交值\(千元\)$/);sell=index(/^昨日值\(千元\)$/);net=index(/^(?:增減值|值增額|值縮額)\(千元\)$/);}
 assert.equal(raw.rows.length,50,'incomplete ranking');const seen=new Set();let previous;
 const rows=raw.rows.map((r,i)=>{
   assert.equal(r.cells.length,h.length);const c=r.cells.map(norm);assert.equal(numeric(c[0],true),i+1);
   const code=String(r.href??'').match(/^javascript:Link2Stk\(['"][A-Z]{2}([0-9]{4,6}[A-Z]?)['"]\);?$/i)?.[1];
   assert(code&&c[1].startsWith(code)&&c[1].slice(code.length).trim(),'invalid security link/name');
   assert(!seen.has(code),'duplicate stock');seen.add(code);
   const price=numeric(c[2]),change=numeric(c[3]),pct=numeric(c[4].replace(/%$/,''));assert(price>0&&c[4].endsWith('%'));
   const v=numeric(c[net],true),b=numeric(c[buy],true),s=numeric(c[sell],true);
   assert(b>=0&&s>=0&&Math.abs(b-s-v)<=1,'amount/rounding mismatch');
   assert(v*g.side>0,'wrong direction');if(previous!==undefined)assert((previous-v)*g.side>=0,'wrong rank order');previous=v;
   return {rank:i+1,code,name:c[1].slice(code.length).trim(),price,change,pct,buy:b,sell:s,net:v};
 });
 return rows;
}
function csvFor(name,rows){
 const g=groupFor(name),detail=g.kind!=='foreign',columns=['Rank','Stock','Price','Change','ChangePercent',...(detail?['Buy','Sell']:[]),name.includes('賣超')?'NetSell':'NetBuy'];
 return [columns,...rows.map(r=>[r.rank,r.code+' '+r.name,r.price.toFixed(2),(r.change>0?'+ ':'')+r.change.toFixed(2),(r.pct>0?'+':'')+r.pct.toFixed(2)+'%',...(detail?[fmt(r.buy),fmt(r.sell)]:[]),fmt(r.net)])].map(r=>r.map(quote).join(',')).join('\n')+'\n';
}
function build(candidate,calendar){
 assert(candidate.schema_version===1&&candidate.source==='MoneyDJ'&&validDate(candidate.date)&&candidate.date>=START);
 assert(Array.isArray(candidate.pages)&&candidate.pages.length===36,'expected 36 pages');
 const byName=new Map(candidate.pages.map(p=>[p.name,p]));assert.equal(byName.size,36,'duplicate pages');
 const outputs={};for(const name of NAMES){
   const p=byName.get(name);assert(p,'missing '+name);
   const t=new Date(p.observed_at);assert(Number.isFinite(t.getTime())&&t.toISOString()===p.observed_at);
   assert.equal(resolveDate(p.raw.date,t,calendar,candidate.date),candidate.date);
   outputs[twse.filename(candidate.date,name)]=csvFor(name,parse(p.raw,name,candidate.date));
 }
 const times=candidate.pages.map(p=>p.observed_at).sort();
 assert(Date.parse(times.at(-1))-Date.parse(times[0])<=20*60*1000,'collection time skew');
 const evening=Date.parse(times[0])>=Date.parse(iso(candidate.date)+'T20:00:00+08:00');
 return {outputs,stage:evening?'evening_verified':'preliminary',observed_at:times.at(-1),content_sha256:sha(JSON.stringify(outputs))};
}
// Independent official comparison, using immutable TWSE source receipts when available.
function compareTwse(root,date,moneyOutputs){
 let receipt;try{receipt=json(root,twse.receiptPath(date));}catch(e){if(e.code==='ENOENT')return {status:'NOT_AVAILABLE'};return {status:'INVALID_RECEIPT',error:e.message};}
 try{
   const official=twse.rebuildReceiptOutputs(root,date,receipt);
   const signature=csv=>csv.trim().split(/\r?\n/).slice(1).map(line=>{
     const code=line.match(/^\d+,([0-9]{4,6}[A-Z]?) /)?.[1];
     const amount=line.match(/,("?[-+0-9,]+"?)$/)?.[1];
     // Parse last field without swallowing earlier quoted numeric fields.
     const fields=line.match(/("(?:[^"]|"")*"|[^,]+)(?:,|$)/g)||[];
     const net=fields.at(-1)?.replaceAll('"','').replaceAll(',','').trim();
     assert(code&&amount&&/^-?\d+$/.test(net),'comparison CSV parse error');return code+':'+net;
   });
   const rows=Object.entries(official).map(([file,body])=>({file,match:JSON.stringify(signature(body))===JSON.stringify(signature(moneyOutputs[file]))}));
   return {status:'COMPARED',official_stage:receipt.stage,matched:rows.filter(x=>x.match).length,total:rows.length,mismatched:rows.filter(x=>!x.match).map(x=>x.file)};
 }catch(e){return {status:'INVALID_RECEIPT',error:e.message};}
}
function inspect(root,date){
 let r;try{r=json(root,receiptPath(date));}catch(e){return {stage:e.code==='ENOENT'?'missing':'invalid',error:e.message};}
 try{
   if(r.schema_version===2)return require('./moneydj_rankings_independent').inspect(root,date,r);
   assert.equal(r.candidate.date,date);const built=build(r.candidate,json(root,'config/twse_non_trading_days.json'));
   assert.equal(r.stage,built.stage);assert.equal(r.content_sha256,built.content_sha256);assert.equal(r.observed_at,built.observed_at);
   assert.equal(Object.keys(r.outputs).length,36);
   for(const [name,body] of Object.entries(built.outputs))assert(r.outputs[name]===sha(body)&&sha(read(root,'data_fubon/'+name))===sha(body),'CSV hash mismatch '+name);
   return {stage:r.stage,verified:36,observed_at:r.observed_at,content_sha256:r.content_sha256,run_id:r.run_id};
 }catch(e){return {stage:'invalid',error:e.message};}
}
function write(root,p,body){
 const f=path.join(root,p);fs.mkdirSync(path.dirname(f),{recursive:true});const tmp=f+'.'+process.pid+'.tmp';fs.writeFileSync(tmp,body);fs.renameSync(tmp,f);
}
function publish(root,candidate){
 const built=build(candidate,json(root,'config/twse_non_trading_days.json')),date=candidate.date,old=inspect(root,date);
 if(old.stage==='invalid')throw Error('existing MoneyDJ receipt invalid; preserve for repair: '+old.error);
 if(old.observed_at&&old.observed_at>built.observed_at)return {status:'STALE',date,stage:old.stage};
 if(old.content_sha256===built.content_sha256&&old.stage===built.stage)return {status:'UNCHANGED',date,stage:old.stage};
 if(old.stage==='evening_verified'&&built.stage!=='evening_verified')throw Error('cannot replace evening version with preliminary');
 const receipt={schema_version:1,source:'MoneyDJ',stage:built.stage,observed_at:built.observed_at,content_sha256:built.content_sha256,run_id:process.env.GITHUB_RUN_ID||null,twse_crosscheck:compareTwse(root,date,built.outputs),candidate,outputs:Object.fromEntries(Object.entries(built.outputs).map(([n,b])=>[n,sha(b)]))};
 // All pages and output bytes were validated before any canonical file change.
 for(const [name,body] of Object.entries(built.outputs))write(root,'data_fubon/'+name,body);
 write(root,receiptPath(date),JSON.stringify(receipt,null,2)+'\n');
 assert.equal(inspect(root,date).verified,36);
 return {status:'WRITTEN',date,stage:built.stage};
}
async function extract(page){
 return page.evaluate(()=>{
   const t=document.querySelector('#oMainTable');if(!t||document.querySelectorAll('#oMainTable').length!==1)throw Error('ranking table missing');
   const head=t.querySelector('tr#oScrollHead'),menu=t.querySelector('tr#oScrollMenu');
   if(!head||!menu||head.querySelectorAll('div.t11').length!==1||head.querySelectorAll('select').length!==1)throw Error('ranking header missing');
   const rows=Array.from(t.rows).filter(r=>r!==head&&r!==menu);
   return {url:location.href,selected:head.querySelector('select').selectedOptions[0].textContent,date:head.querySelector('div.t11').textContent,headers:Array.from(menu.cells,c=>c.innerText),rows:rows.map(r=>({cells:Array.from(r.cells,c=>c.innerText),href:r.cells[1]?.querySelector('a')?.getAttribute('href')}))};
 });
}
async function crawl(root,target=''){
 const calendar=json(root,'config/twse_non_trading_days.json');if(target)assert(validDate(target)&&latestDates(new Date(),calendar).includes(target),'manual date must be one of latest two trading dates');
 const {chromium}=require('playwright');const browser=await chromium.launch({headless:true});const page=await browser.newPage();
 const pages=[];let date='';
 async function accept(response){
   assert(response&&response.status()===200,'HTTP rejected: '+response?.status());
   await page.locator('#oScrollHead select').waitFor({state:'visible',timeout:20000});
   const raw=await extract(page);return raw;
 }
 try{
   for(const g of GROUPS){
     let raw=await accept(await page.goto(g.base,{waitUntil:'domcontentloaded',timeout:30000}));
     for(const name of g.names){
       if(norm(raw.selected)!==name){
         await delay(1200);
         const [response]=await Promise.all([page.waitForNavigation({waitUntil:'domcontentloaded',timeout:30000}),page.locator('#oScrollHead select').selectOption({label:name})]);
         raw=await accept(response);
       }
       const observed_at=new Date().toISOString(),pageDate=resolveDate(raw.date,new Date(observed_at),calendar,target);
       if(!date)date=pageDate;assert.equal(pageDate,date,'mixed source dates; preserve canonical files');
       parse(raw,name,date);pages.push({name,observed_at,raw});
       console.log('VALIDATED',name,date,50);
     }
     await delay(1200);
   }
   const candidate={schema_version:1,source:'MoneyDJ',date,pages};build(candidate,calendar);return candidate;
 }finally{await browser.close();}
}
async function main(){
 const [mode,file,target='']=process.argv.slice(2);assert(file);
 if(mode==='--crawl'){const c=await crawl(ROOT,target);fs.writeFileSync(file,JSON.stringify(c));console.log('FULL 36/36',c.date);}
 else if(mode==='--compare-twse'){const r=json(ROOT,receiptPath(file));console.log(JSON.stringify(compareTwse(ROOT,file,build(r.candidate,json(ROOT,'config/twse_non_trading_days.json')).outputs),null,2));}
 else if(mode==='--publish'){const r=publish(ROOT,JSON.parse(fs.readFileSync(file)));console.log(JSON.stringify(r));if(process.env.GITHUB_OUTPUT)fs.appendFileSync(process.env.GITHUB_OUTPUT,'status='+r.status+'\ndate='+r.date+'\nstage='+r.stage+'\n');}
 else throw Error('unknown mode');
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1;});
module.exports={START,GROUPS,NAMES,receiptPath,resolveDate,parse,csvFor,build,inspect,publish,crawl,extract,compareTwse};

