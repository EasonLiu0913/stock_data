const fs=require('fs'),vm=require('vm'),assert=require('assert');
const code=fs.readFileSync('public/stock-futures-expiry-heatmap.js','utf8');
const defaults={hmMarket:'all',hmRegime:'all',hmGroup:'core',hmDirection:'abs',hmMin:'0',hmSearch:'',hmSort:'market',market:'stock'};
const elements=new Map(), handlers=new Map(), downloads=[],fetches=[];
function el(id){
 if(!elements.has(id))elements.set(id,{value:defaults[id]??'',innerHTML:'',textContent:'',className:'',hidden:false,checked:false,disabled:false,addEventListener(type,fn){handlers.set(id+':'+type,fn)},querySelectorAll(){return []},querySelector(){return null},classList:{toggle(){}},setAttribute(){},scrollIntoView(){},dispatchEvent(e){handlers.get(id+':'+e.type)?.(e)}});return elements.get(id);
}
const sandbox={document:{getElementById:el,createElement:()=>({click(){downloads.push(this.download)}})},window:{addEventListener(){}},history:{replaceState(){}},location:{hash:'#heatmap',pathname:'/public/stock-futures-expiry-study.html',search:''},fetch:async u=>{fetches.push(u);const p='public/'+u.replace('./','');return {ok:fs.existsSync(p),status:200,json:async()=>JSON.parse(fs.readFileSync(p,'utf8'))}},console,setTimeout,clearTimeout,URL:{createObjectURL(){return 'blob:test'},revokeObjectURL(){},},Blob,Date,Event};
sandbox.URL=class extends URL{static createObjectURL(){return 'blob:test'}static revokeObjectURL(){}};
vm.createContext(sandbox);
const delay=()=>new Promise(r=>setTimeout(r,50)),act=(id,type,e={})=>handlers.get(id+':'+type)?.(e);
const sw=(id,mode)=>act(id,'click',{target:{closest(){return {dataset:{mode}}}}});
(async()=>{
 vm.runInContext(code,sandbox);await delay();assert(el('hmStatus').textContent.includes('254 / 254'));assert(el('hmCoverage').textContent.includes('21 指標'));assert(el('hmBody').innerHTML.includes('2330 台積電'));assert(!el('expiryHeatmap').hidden);
 el('hmSearch').value='2330';act('hmSearch','input');await delay();assert(el('hmStatus').textContent.includes('1 / 254'));assert(el('hmSummary').innerHTML.includes('有效 n='));assert(el('hmDetailData').innerHTML.includes('跨月份結果'));
 assert(el('hmBody').innerHTML.includes('+0.89'));assert(el('hmBody').innerHTML.includes('+0.72'));
 const old=el('hmBody').innerHTML;sw('hmTiming','lead');await delay();assert(el('hmStatus').textContent.includes('隔日訊號'));assert.notStrictEqual(el('hmBody').innerHTML,old);assert(el('hmDetailData').innerHTML.includes('次交易日'));
 sw('hmOutcome','excess');await delay();assert(el('hmStatus').textContent.includes('大盤超額'));assert(fetches.some(u=>u.endsWith('all-lead_excess.json')));
 sw('hmOutcome','abs');await delay();assert(el('hmStatus').textContent.includes('絕對漲跌'));
 el('hmRegime').value='bear';act('hmRegime','change');await delay();assert(el('hmStatus').textContent.includes('2 個結算月份'));assert(el('hmStable').disabled);assert(el('hmMonth').innerHTML.includes('202611'));assert(!el('hmMonth').innerHTML.includes('202601'));
 el('hmGroup').value='期貨大戶';act('hmGroup','change');await delay();assert(el('hmHead').innerHTML.includes('前5大買賣方比率差'));assert(!el('hmHead').innerHTML.includes('外資'));
 act('hmBody','click',{target:{closest(){return {dataset:{hmstock:'2330',hmfactor:'top5'}}}}});await delay();assert(el('hmSummary').innerHTML.includes('前5大買賣方比率差'));assert(el('hmDetailData').innerHTML.includes('期貨大戶'));
 el('hmMonth').value='202611';act('hmMonth','change');await delay();assert(el('hmDetailData').innerHTML.includes('202611'));
 act('hmDownload','click');assert(downloads[0].includes('bear_lead_abs'));
 el('hmSearch').value='';el('hmMarket').value='TPEx';act('hmSearch','input');await delay();assert(!el('hmBody').innerHTML.includes('2330 台積電'));assert(el('hmBody').innerHTML.includes('TPEx'));
 act('expiryTabMonthly','click');assert(!el('expiryMonthly').hidden&&el('expiryHeatmap').hidden);act('expiryTabHeatmap','click');assert(el('expiryMonthly').hidden&&!el('expiryHeatmap').hidden);
 act('hmReset','click');await delay();assert(el('hmStatus').textContent.includes('254 / 254'));const all=JSON.parse(fs.readFileSync('public/stock-futures-expiry-correlation-all-same_raw.json'));assert(all.rows['2330'][0][0]===0.8888);assert(all.rows['2330'][8][0]===0.7216);
 console.log('PASS 254 stocks, raw/excess/volatility, same/lead, 2-month bear group, factor filter, current detail/month, CSV, OTC, original tabs/reset, 2330 exact correlations.');
})().catch(e=>{console.error(e);process.exitCode=1});
