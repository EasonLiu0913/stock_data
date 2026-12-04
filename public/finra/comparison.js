'use strict';
(() => {
const names={finra:'FINRA 融資',sp500:'S&P 500',nasdaq100:'Nasdaq 100',dow:'道瓊工業',sox:'費城半導體',russell2000:'Russell 2000'};
const colors=['#b86b10','#2563eb','#9333ea','#16816d','#c53046','#64748b'];
const keys=Object.keys(names), active=new Set(keys);
const $=id=>document.getElementById(id);
const finite=v=>typeof v==='number'&&Number.isFinite(v);
const fmt=v=>finite(v)?v.toFixed(2):'—';
const previous=m=>{let [y,k]=m.split('-').map(Number);return k===1?(y-1)+'-12':y+'-'+String(k-1).padStart(2,'0')};
const ret=(a,b)=>finite(a)&&finite(b)&&b>0?(a/b-1)*100:null;
function correlation(pairs){
 const p=pairs.filter(([a,b])=>finite(a)&&finite(b)),n=p.length;
 if(n<3)return {r:null,n};
 const a=p.reduce((s,x)=>s+x[0],0)/n,b=p.reduce((s,x)=>s+x[1],0)/n;
 let xy=0,xx=0,yy=0;for(const [x,y] of p){xy+=(x-a)*(y-b);xx+=(x-a)**2;yy+=(y-b)**2}
 return {r:xx&&yy?Math.max(-1,Math.min(1,xy/Math.sqrt(xx*yy))):null,n};
}
function model(history,indices){
 const h=new Map(history.rows.map(r=>[r.reference_month,r]));
 const aligned=new Set(indices.aligned_months);
 const allMonths=[...new Set([...h.keys(),...aligned])].sort().filter(m=>m>=history.rows[0].reference_month);
 const rows=allMonths.map(m=>{
 const level={finra:h.get(m)?.debit_usd_million??null},returns={finra:h.get(m)?.mom_pct??null};
 for(const k of keys.slice(1)){
 const s=indices.series[k].months;level[k]=aligned.has(m)?s[m]?.close??null:null;
 returns[k]=aligned.has(m)&&aligned.has(previous(m))?ret(level[k],s[previous(m)]?.close):null;
 }
 return {month:m,level,returns};
 });
 return rows;
}
function shiftMonth(m,n){let [y,k]=m.split('-').map(Number),q=y*12+k-1+n;return Math.floor(q/12)+'-'+String(q%12+1).padStart(2,'0')}
function lagCorrelation(rows,key,window=0){
 const lookup=new Map(rows.map(r=>[r.month,r]));
 const available=rows.filter(r=>finite(r.level.finra));
 const sample=window?available.slice(-window):available;
 return Array.from({length:13},(_,i)=>{const lag=i-6;return {lag,...correlation(sample.map(r=>[r.returns.finra,lookup.get(shiftMonth(r.month,lag))?.returns[key]]))}});
}
if(typeof module!=='undefined'&&module.exports){module.exports={model,correlation,previous,ret,shiftMonth,lagCorrelation};return}
let rows=[],windowSize=12;
function element(tag,txt){const e=document.createElement(tag);e.textContent=txt;return e}
function load(url){return fetch(url,{cache:'no-cache'}).then(r=>{if(!r.ok)throw Error('HTTP '+r.status+' '+url);return r.json()})}
function draw(){
 if(!rows.length)return;
 const mode=$('compare-mode').value;
 const shown=windowSize?rows.slice(-windowSize):rows;
 const base=shown.find(r=>keys.every(k=>finite(r.level[k])&&r.level[k]>0));
 const values=shown.map(r=>({month:r.month,v:Object.fromEntries(keys.map(k=>[k,mode==='return'?r.returns[k]:base&&finite(r.level[k])?r.level[k]/base.level[k]*100:null]))}));
 const svg=$('compare-chart');svg.replaceChildren();
 function s(tag,attrs,txt){let e=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,v);if(txt!==undefined)e.textContent=txt;svg.append(e);return e}
 const nums=values.flatMap(r=>keys.filter(k=>active.has(k)).map(k=>r.v[k])).filter(finite);
 if(nums.length){
 let lo=Math.min(...nums,mode==='return'?0:100),hi=Math.max(...nums,mode==='return'?0:100);if(lo===hi){lo-=1;hi+=1}
 const x=i=>72+i*800/Math.max(1,shown.length-1),y=v=>310-(v-lo)*280/(hi-lo);
 for(let i=0;i<=5;i++){let v=lo+(hi-lo)*i/5;s('line',{x1:72,x2:872,y1:y(v),y2:y(v),stroke:'#dce3ec'});s('text',{x:65,y:y(v)+4,'text-anchor':'end','font-size':12,fill:'#586579'},fmt(v))}
 keys.forEach((k,j)=>{if(!active.has(k))return;let d='',prev=false;values.forEach((r,i)=>{if(!finite(r.v[k])){prev=false;return}d+=(prev?' L':' M')+x(i)+' '+y(r.v[k]);prev=true});s('path',{d,fill:'none',stroke:colors[j],'stroke-width':2.2})});
 for(const i of new Set([0,Math.floor((shown.length-1)/2),shown.length-1]))s('text',{x:x(i),y:336,'text-anchor':i===0?'start':i===shown.length-1?'end':'middle','font-size':12},shown[i].month);
 }
 $('compare-note').textContent=(mode==='level'?'共同基期：'+(base?.month??'無共同資料'):'月漲跌幅：相對前一個曆月')+'｜未公布融資月份留白；非含息指數。';
 $('compare-head').replaceChildren(...['月份',...keys.map(k=>names[k])].map(v=>element('th',v)));
 $('compare-rows').replaceChildren(...values.slice().reverse().map(r=>{let tr=element('tr','');tr.append(element('td',r.month),...keys.map(k=>element('td',fmt(r.v[k]))));return tr}));
 const common=rows.filter(r=>finite(r.level.finra));
 const lagWindow=Number($('lag-window').value);
 const lagResults=Object.fromEntries(keys.slice(1).map(k=>[k,lagCorrelation(rows,k,lagWindow)]));
 $('lag-rows').replaceChildren(...Array.from({length:13},(_,i)=>{let tr=element('tr','');tr.append(element('td',String(i-6)));for(const k of keys.slice(1)){const v=lagResults[k][i];let td=element('td',fmt(v.r)+' / '+v.n);if(finite(v.r))td.style.backgroundColor=v.r>=0?'rgba(201,65,55,'+Math.abs(v.r)*0.55+')':'rgba(55,125,191,'+Math.abs(v.r)*0.55+')';tr.append(td)}return tr})); 
 $('correlation-rows').replaceChildren(...keys.slice(1).map(k=>{let tr=element('tr','');tr.append(element('td',names[k]));for(const n of [12,24,36,60,0]){const p=(n?common.slice(-n):common).map(r=>[r.returns.finra,r.returns[k]]);const v=correlation(p);tr.append(element('td',fmt(v.r)+' / '+v.n))}return tr}));
}
for(const [i,k] of keys.entries()){let l=element('label','');let box=document.createElement('input');box.type='checkbox';box.checked=true;box.onchange=()=>{if(box.checked)active.add(k);else active.delete(k);draw()};let label=element('span',names[k]);label.style.color=colors[i];l.append(box,label);$('series-controls').append(l)}
$('compare-mode').onchange=draw;
$('lag-window').onchange=draw;
$('ranges').addEventListener('click',e=>{if(e.target.tagName!=='BUTTON')return;windowSize=({'6個月':6,'1年':12,'3年':36,'5年':60,'10年':120,'全部':0})[e.target.textContent]??12;draw()});
Promise.all([load('../data/finra-margin/history.json'),load('../data/finra-margin/monthly-indices.json')]).then(([h,i])=>{
 rows=model(h,i);$('compare-status').textContent='融資最新 '+h.rows.at(-1).reference_month+'｜指數最新 '+i.aligned_months.at(-1)+'｜共同月份 '+rows.filter(r=>keys.every(k=>finite(r.level[k]))).length;draw();
}).catch(e=>$('compare-status').textContent='比較資料載入失敗：'+e.message);
})();
