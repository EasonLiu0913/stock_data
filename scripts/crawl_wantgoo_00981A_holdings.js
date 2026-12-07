'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {assertDate,assertFreshHoldings}=require('./pocket_00981a_freshness');
const URL='https://www.wantgoo.com/stock/etf/00981a/constituent';
const fields=['日期','標的代號','標的名稱','權重(%)','持有數','單位'];
const cashMap={'現金':['C_NTD','CASH'],'期貨保證金':['M_NTD','MARGIN'],'附買回債券':['RP_NTD','RP'],'應收付證券款':['RDI_NTD','RECEIVABLES FOR DISPOSAL OF INVESTMENTS']};
const industries={'半導體':'半導體業','半導':'半導體業','電子零組件':'電子零組件業','電零':'電子零組件業','電腦週邊':'電腦及週邊設備業','通信網路':'通信網路業','通信':'通信網路業','其它電子':'其他電子業','電機':'電機機械','金融':'金融保險','航運':'航運業','光電':'光電業','鋼鐵':'鋼鐵工業','汽車':'汽車工業','玻璃':'玻璃陶瓷'};
function num(v,percent=false){const s=String(v??'').trim().replace(/,/g,'');if(percent&&!s.endsWith('%'))throw Error('Expected percent');const n=percent?s.slice(0,-1):s;if(!/^[+-]?\d+(\.\d+)?$/.test(n)||!Number.isFinite(Number(n)))throw Error('Invalid number: '+s);return Number(n);}
function normalize(snapshot,target){
  assertDate(target); if(snapshot.url!==URL)throw Error('Unexpected source URL');
  for(const k of ['stocks','futures','industry'])if(snapshot[k]?.date!==target)throw Error('Date mismatch: '+k);
  const holdings=[],seen=new Set();
  function add(symbol,name,weightPercent,quantity,unit){if(!symbol||seen.has(symbol)||!name||!Number.isFinite(quantity))throw Error('Invalid/duplicate asset '+symbol);seen.add(symbol);holdings.push({rank:0,date:target,symbol,name,weightPercent,quantity,unit});}
  for(const row of snapshot.stocks.rows){if(row.length<8)throw Error('Stock row width');const m=/^(.+?)\s+(\d{4,6}[A-Z]?)$/i.exec(row[0]);if(!m)throw Error('Unrecognized stock '+row[0]);const q=num(row[4]),w=num(row[7],true);if(!Number.isSafeInteger(q)||q<0||w<0||w>100)throw Error('Invalid equity');add(m[2],m[1],w,q,'股');}
  if(!holdings.length)throw Error('Empty stocks');
  for(const row of snapshot.futures.rows){if(row.length!==4)throw Error('Future row width');const m=/^(.+?)\s+([A-Z0-9]+)$/.exec(row[0]);if(!m)throw Error('Unknown future');const q=num(row[1]);if(!Number.isSafeInteger(q))throw Error('Invalid contracts');add(m[2],m[1],num(row[3],true),q,'口');}
  const cashSeen=new Set();
  for(const row of snapshot.cash.rows){const m=cashMap[row[0]];if(!m||row.length!==2||!/^NTD\s*[+-]?[\d,]+$/.test(row[1]))throw Error('Unknown cash asset');cashSeen.add(row[0]);add(m[0],m[1],null,num(row[1].replace(/^NTD\s*/,'')),'元');}
  if(cashSeen.size!==4)throw Error('Incomplete other assets');
  for(const s of snapshot.unsupported||[])if(s.rows.length)throw Error('Unsupported nonempty asset section '+s.heading);
  holdings.sort((a,b)=>(b.weightPercent??-Infinity)-(a.weightPercent??-Infinity));holdings.forEach((h,i)=>h.rank=i+1);
  const equities=holdings.filter(h=>h.unit==='股'),total=equities.reduce((s,h)=>s+h.weightPercent,0);
  if(total<=0||total>100.5)throw Error('Invalid total equity weight');
  const summary={date:target,totalRows:holdings.length,equityRows:equities.length,cashRows:cashSeen.size,totalWeightPercent:Number(total.toFixed(2))};
  assertFreshHoldings(summary,holdings,target);
  const groups=new Map();
  for(const line of snapshot.industry.rows){const m=/^(上市|上櫃)(.+?)\s+([\d.]+%)$/.exec(line);if(!m||!industries[m[2]])throw Error('Unknown industry '+line);const k=industries[m[2]];groups.set(k,(groups.get(k)||0)+num(m[3],true));}
  const distribution=[...groups].map(([industry,w])=>({date:target,industry,weightPercent:Number(w.toFixed(2))})).sort((a,b)=>b.weightPercent-a.weightPercent);
  if(!distribution.length)throw Error('Missing industry');
  const industryTotal=distribution.reduce((s,h)=>s+h.weightPercent,0);
  if(Math.abs(industryTotal-total)>0.5)throw Error('Industry/equity weight discrepancy');
  const base={source:'Wantgoo 玩股網',sourceUrl:URL,etfId:'00981A',fetchedAt:new Date().toISOString()};
  return {holdings:{...base,title:'00981A ETF 持股內容',fields,summary,rawData:holdings.map(h=>[h.date,h.symbol,h.name,h.weightPercent===null?'':String(h.weightPercent),String(h.quantity),h.unit]),holdings,sourceNotes:['Future symbol uses disclosed root when expiry absent; no inferred expiry.','Other assets date inherited from same-page constituent snapshot.']},industry:{...base,title:'00981A ETF 產業分布比重',fields:['日期',...distribution.map(d=>d.industry)],summary:{date:target,totalRows:distribution.length,positiveRows:distribution.filter(d=>d.weightPercent>0).length,totalWeightPercent:Number(industryTotal.toFixed(2))},rawData:[[target,...distribution.map(d=>String(d.weightPercent))]],distribution}};
}
function assertPublicPage(status,title,body,actualUrl){
 if(status===403||status===429)throw Error('ACCESS_STOP: HTTP '+status+'; no retry or data write');
 if(!Number.isInteger(status)||status<200||status>=300)throw Error('HTTP '+status);
 if(actualUrl!==URL||/just a moment|attention required|checking your browser|verify you are human|請確認您是人類|正在驗證您的瀏覽器/i.test(title+' '+body))throw Error('ACCESS_STOP: verification or redirect; no retry or data write');
}
async function capture(){
 const {chromium}=require('playwright');const browser=await chromium.launch();
 try{const page=await browser.newPage({locale:'zh-TW',timezoneId:'Asia/Taipei'});const response=await page.goto(URL,{waitUntil:'domcontentloaded',timeout:30000});
 const status=response?.status();if(status===403||status===429||!response?.ok())assertPublicPage(status,'','',URL);
 assertPublicPage(status,await page.title(),await page.locator('body').innerText({timeout:5000}),page.url());
 const snapshot=await page.evaluate(()=>{
 const headings=[...document.querySelectorAll('h2')];function section(label){const h=headings.find(e=>e.innerText.trim()===label);if(!h)throw Error('Missing section '+label);const range=document.createRange();range.setStartAfter(h);const next=headings[headings.indexOf(h)+1];if(next)range.setEndBefore(next);else range.setEndAfter(document.body.lastChild);const frag=range.cloneContents();const txt=frag.textContent;const dates=[...new Set((txt.match(/20\d{2}\/\d{2}\/\d{2}/g)||[]))];const table=frag.querySelector('table');return {heading:label,date:dates.length===1?dates[0].replace(/\//g,''):null,rows:table?[...table.querySelectorAll('tr')].map(tr=>[...tr.querySelectorAll('td')].map(td=>td.textContent.trim().replace(/\s+/g,' '))).filter(r=>r.length):[],text:txt};}
 const industry=section('產業類股比重');industry.rows=industry.text.match(/(?:上市|上櫃)[^\s%]+[\s]*[\d.]+%/g)||[];
 return {url:location.href,stocks:section('股票持股明細'),futures:section('期貨部位明細'),industry,cash:section('其他資產'),unsupported:['選擇權部位明細','利率期貨部位明細','債券持倉明細','基金持有明細','附買回債券明細'].map(section)};
 });return {snapshot,html:await page.content()};}finally{await browser.close();}
}
function save(result,target,html,dir=path.resolve(__dirname,'../data_pocket')){
 fs.mkdirSync(dir,{recursive:true});const write=(file,data)=>{const p=path.join(dir,file),tmp=p+'.tmp';fs.writeFileSync(tmp,JSON.stringify(data,null,2));fs.renameSync(tmp,p);};
 const hf='00981A_holdings_'+target+'.json',inf='00981A_industry_distribution_'+target+'.json',hl='00981A_holdings_latest.json',il='00981A_industry_distribution_latest.json';
 const sha=crypto.createHash('sha256').update(html).digest('hex');for(const v of Object.values(result))v.sourceHtmlSha256=sha;
 const raw='00981A_wantgoo_'+target+'_'+sha+'.html';if(!fs.existsSync(path.join(dir,raw)))fs.writeFileSync(path.join(dir,raw),html,{flag:'wx'});
 for(const [file,value] of [[hf,result.holdings],[inf,result.industry]])if(!fs.existsSync(path.join(dir,file)))write(file,value);
 for(const [file,value] of [[hl,result.holdings],[il,result.industry]]){const p=path.join(dir,file);if(!fs.existsSync(p)||JSON.parse(fs.readFileSync(p)).summary.date<target)write(file,value);}
 const marker='00981A_update_'+target+'.json';if(!fs.existsSync(path.join(dir,marker)))write(marker,{source:'Wantgoo 玩股網',etfId:'00981A',updateDate:target,updatedAt:result.holdings.fetchedAt,holdings:{file:hf,latestFile:hl,dataDate:target,rows:result.holdings.summary.totalRows},industryDistribution:{file:inf,latestFile:il,dataDate:target,rows:result.industry.summary.totalRows,positiveRows:result.industry.summary.positiveRows}});
 const files=fs.readdirSync(dir).sort();write('files.json',{holdings:files.filter(f=>/^00981A_holdings_\d{8}\.json$/.test(f)),industryDistribution:files.filter(f=>/^00981A_industry_distribution_\d{8}\.json$/.test(f)),updates:files.filter(f=>/^00981A_update_\d{8}\.json$/.test(f)),latest:{holdings:hl,industryDistribution:il}});
}
async function main(){const target=assertDate(process.env.WANTGOO_EXPECTED_HOLDINGS_DATE);const {snapshot,html}=await capture();const result=normalize(snapshot,target);save(result,target,html);console.log('Accepted Wantgoo '+target, result.holdings.summary,result.industry.summary);}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={normalize,save,assertPublicPage,URL};
