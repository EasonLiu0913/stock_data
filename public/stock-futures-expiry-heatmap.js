'use strict';
(function(){
  const el=id=>document.getElementById(id),esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),valid=x=>typeof x==='number'&&Number.isFinite(x);
  const fmt=(v,n=2)=>valid(v)?v.toFixed(n):'—',signed=(v,n=2)=>valid(v)?(v>0?'+':'')+v.toFixed(n):'—',ret=v=>valid(v)?signed(v)+'%':'—',color=v=>!valid(v)?'na':v>0?'up':v<0?'down':'neutral';
  const prefix='./stock-futures-expiry-correlation-',cache=new Map(),matrixCache=new Map(),core=['market','futures','basis','oi','vol','foreign','trust','dealerSelf','dealerHedge','top5','margin','short'];
  const labels={same:'同日連動',lead:'隔日訊號',raw:'原始漲跌',excess:'大盤超額',abs:'絕對漲跌（波動）',all:'全年',bull:'多頭',bear:'空頭',range:'震盪'};
  let meta=null,matrix=null,shown=[],columns=[],timing='same',outcome='raw',selectedCode=null,selectedFactor='market',selectedMonth=null,loadToken=0,detailToken=0,initialized=false,initPromise=null;
  async function json(url){
    if(!cache.has(url))cache.set(url,fetch(url).then(r=>{if(!r.ok)throw Error('HTTP '+r.status+' '+url);return r.json()}));
    try{return await cache.get(url)}catch(e){cache.delete(url);throw e}
  }
  function metricById(id){return meta?.metricOrder.find(x=>x.id===id)}
  function metricIndex(id){return meta?.metricOrder.findIndex(x=>x.id===id)??-1}
  function getCell(code,id){const i=metricIndex(id);return i>=0?matrix?.[code]?.[i]??[null,0]:[null,0]}
  function renderedCell(c){return valid(c[0])&&c[1]>=Number(el('hmMin').value||0)}
  function niceMetric(m){return m.label+'｜'+m.group}
  function safeHref(url){
    if(typeof url!=='string')return '';
    if(url.startsWith('./stock-futures-expiry-data-')&&/^[.][/][a-zA-Z0-9.-]+$/.test(url))return url;
    try{const u=new URL(url);return u.protocol==='https:'?u.href:''}catch{return ''}
  }
  function sourceLink(url,name){const href=safeHref(url);return href?'<a class="hm-source-link" target="_blank" rel="noopener" href="'+esc(href)+'">'+esc(name)+' ↗</a>':''}
  function updateOptions(){
    const group=el('hmGroup').value||'core';
    columns=meta.metricOrder.filter(m=>group==='all'||group==='core'&&core.includes(m.id)||m.group===group);
    const old=el('hmSort').value;
    el('hmSort').innerHTML='<option value="code">股票代號</option><option value="post">結算後7日平均（原始）</option><option value="excessPost">結算後7日平均（超額）</option>'+columns.map(m=>'<option value="'+esc(m.id)+'">'+esc(m.label)+'</option>').join('');
    el('hmSort').value=['code','post','excessPost',...columns.map(m=>m.id)].includes(old)?old:(columns[0]?.id||'code');
    el('hmDetailFactor').innerHTML=meta.metricOrder.map(m=>'<option value="'+esc(m.id)+'">'+esc(niceMetric(m))+'</option>').join('');
    el('hmDetailFactor').value=selectedFactor;
  }
  function setSegments(id,mode){for(const b of el(id).querySelectorAll('button')){const on=b.dataset.mode===mode;b.classList.toggle('active',on);b.setAttribute('aria-pressed',String(on))}}
  function refreshExplanation(){
    const base=timing==='same'?'將當日指標與當日股價表現配對，適合觀察同步性，不代表訊號先於股價。':'將當日已發生的指標與同一結算窗口內下一交易日股價表現配對；D+7 不跨窗口。盤後公布的法人、OI等不能當作同日盤中交易訊號。';
    const extra=outcome==='excess'?'超額＝個股單日漲跌減 TAIEX 同日漲跌（百分點），不是因果控制；其中與大盤的相關可能因減掉大盤而變化。':outcome==='abs'?'絕對漲跌不分漲跌方向，適合研究量能、振幅等波動敏感度。':'原始漲跌以未除權息調整的現股收盤變化計算。';
    el('hmExplanation').textContent=base+' '+extra;
  }
  async function activate(){
    if(meta)return;
    if(!initPromise)initPromise=(async()=>{
      meta=await json(prefix+'index.json');
      if(meta.schemaVersion!==1||meta.symbols.length!==meta.stockCount||meta.metricOrder.length<10)throw Error('資料結構驗證失敗');
      el('hmCoverage').textContent=meta.stockCount+' 檔 · '+meta.eventCount.toLocaleString()+' 股票月份 · '+meta.metricOrder.length+' 指標';
      el('hmProvenance').innerHTML='<p class="description">法人：上市 '+meta.coverage.institutionalReports.TWSE+'/180、上櫃 '+meta.coverage.institutionalReports.TPEx+'/180 份；實際法人有效股日 '+(meta.coverage.institutionalStockDays.TWSE+meta.coverage.institutionalStockDays.TPEx).toLocaleString()+'/'+meta.stockDays.toLocaleString()+'。期貨大戶 '+meta.coverage.largeTraderStockDays.toLocaleString()+'/'+meta.stockDays.toLocaleString()+' 股日。融資融券：上市 '+meta.coverage.marginReports+'/180 份，'+meta.coverage.marginStockDays.toLocaleString()+'/'+meta.coverage.expectedByMarket.TWSE.toLocaleString()+' 股日，上櫃尚未加入。</p><div class="hm-sources">'+sourceLink(meta.sources.largeTrader,'期交所大額交易人')+sourceLink(meta.sources.institutionalTWSE,'上市三大法人')+sourceLink(meta.sources.institutionalTPEx,'上櫃三大法人')+sourceLink(meta.sources.margin,'融資融券')+sourceLink('https://github.com/EasonLiu0913/stock_data/tree/'+meta.sources.originalStudyCommit+'/public','結算原始資料版本')+'</div><p class="description">資料生成 '+esc(new Date(meta.generatedAt).toLocaleString('zh-TW',{timeZone:'Asia/Taipei'}))+'（台灣）；普通股依每月當時到期名單，ETF未納入矩陣。</p>';
      el('hmDefinitions').innerHTML='<p>Spearman 等級相關係數（−1～+1），只使用有效成對觀測；常數、缺值、少於3筆均不計。n是股票日配對數，不是獨立結算月份數。全年探索門檻：n≥115、上下半年各≥25，全年 |ρ|≥0.35、半年各 |ρ|≥0.20且同向。門檻是探索性描述，未做多重檢定與樣本外個股驗證。</p><p>行情依 D−1 指數收盤、SMA20、SMA60：收盤＞MA20＞MA60 為多頭；反向為空頭；其他震盪。多頭5月、空頭2月、震盪5月。分組的樣本較少，不授予全年標籤。</p><p>期貨前五大／前十大買賣方集中度是分別排名的口數比例差，不能視為同一批人的淨多空；結算日全月份大額資料不含當月到期契約。信用籌碼採當日公開數字，可能有後續調帳。</p><ul>'+meta.metricOrder.map(m=>'<li><strong>'+esc(m.label)+'</strong>：'+esc(m.description)+'</li>').join('')+'</ul>';
      updateOptions();el('hmSort').value='market';refreshExplanation();
    })().catch(e=>{meta=null;initPromise=null;throw e});
    return initPromise;
  }
  async function loadMatrix(){
    const token=++loadToken;
    el('hmStatus').textContent='載入指標矩陣…';el('hmBody').innerHTML='<tr><td class="loading">載入矩陣…</td></tr>';
    try{
      await activate();
      const reg=el('hmRegime').value||'all',target=timing+'_'+outcome,k=reg+'-'+target;
      const d=await json(prefix+(reg==='all'?'all-'+target:reg)+'.json');
      if(token!==loadToken)return;
      if(d.regime!==reg||Object.keys(d.rows).length!==meta.stockCount)throw Error('矩陣日期或覆蓋異常');
      matrix=reg==='all'?d.rows:Object.fromEntries(Object.entries(d.rows).map(([code,a])=>[code,a[target]]));
      if(reg!=='all'){el('hmStable').checked=false;el('hmStable').disabled=true}else el('hmStable').disabled=false;
      refreshExplanation();render();
    }catch(e){if(token===loadToken){el('hmStatus').textContent='資料載入失敗：'+e.message;el('hmBody').innerHTML='<tr><td class="loading">資料未取得，請切換分頁或重新整理後再試。</td></tr>'}}
  }
  function eventSubset(r){const reg=el('hmRegime').value;return reg==='all'?r.events:r.events.filter(e=>e.regime===reg)}
  function eventAverage(r,field){let a=eventSubset(r).map(e=>e[field]).filter(valid);return a.length?a.reduce((s,v)=>s+v,0)/a.length:null}
  function rowValue(r,key){
    if(key==='code')return r.code;
    if(key==='post'||key==='excessPost')return eventAverage(r,key);
    const c=getCell(r.code,key);return renderedCell(c)?c[0]:null;
  }
  function render(){
    if(!meta||!matrix)return;const key=el('hmSort').value,dir=el('hmDirection').value,query=el('hmSearch').value.trim().toLowerCase(),market=el('hmMarket').value,reg=el('hmRegime').value,stable=el('hmStable').checked;
    shown=meta.symbols.filter(r=>eventSubset(r).length>0&&(market==='all'||r.market===market)&&(!query||r.code.includes(query)||r.name.toLowerCase().includes(query))&&(!stable||getCell(r.code,key)[6]===true));
    shown.sort((a,b)=>{let x=rowValue(a,key),y=rowValue(b,key);if(x===null||x===undefined)return y===null||y===undefined?a.code.localeCompare(b.code):1;if(y===null||y===undefined)return -1;if(key==='code')return dir==='asc'?b.code.localeCompare(a.code):a.code.localeCompare(b.code);let diff=dir==='abs'?Math.abs(y)-Math.abs(x):dir==='asc'?x-y:y-x;return diff||a.code.localeCompare(b.code)});
    el('hmStable').disabled=reg!=='all'||['code','post','excessPost'].includes(key);if(el('hmStable').disabled&&stable){el('hmStable').checked=false;return render()}
    const sign=dir==='abs'?' |ρ|↓':dir==='asc'?' ↑':' ↓';
    el('hmHead').innerHTML='<tr><th><button type="button" data-hmsort="code">股票／代號</button></th>'+columns.map(m=>'<th><button type="button" class="'+(key===m.id?'hm-current':'')+'" data-hmsort="'+esc(m.id)+'" title="'+esc(m.description)+'">'+esc(m.label)+(key===m.id?esc(sign):'')+'<small>'+esc(m.group)+'</small></button></th>').join('')+'</tr>';
    el('hmBody').innerHTML=shown.length?shown.map(r=>{
      const events=eventSubset(r).length;return '<tr class="'+(r.code===selectedCode?'selected':'')+'"><td><button type="button" class="hm-stock-btn" data-hmstock="'+esc(r.code)+'">'+esc(r.code+' '+r.name)+'<small>'+esc(r.market)+' · '+events+' 結算月</small></button></td>'+columns.map(m=>{
        const c=getCell(r.code,m.id),ok=renderedCell(c),rho=c[0],n=c[1]||0;
        const bg=ok?'background:rgba('+(rho>0?'235,70,91':rho<0?'27,175,106':'103,139,176')+','+(0.08+.48*Math.abs(rho)).toFixed(2)+')':'';
        const hint=esc(r.code+' '+m.label+'｜'+(ok?'ρ '+signed(rho,3):'未顯示')+'｜n='+n+(c[6]?'｜全年探索門檻':''));
        return '<td><button type="button" class="hm-cell '+(ok?'':'hm-none')+'" style="'+bg+'" title="'+hint+'" aria-label="'+hint+'" data-hmstock="'+esc(r.code)+'" data-hmfactor="'+esc(m.id)+'">'+(ok?signed(rho)+(c[6]?' ✦':''):'—')+'<small>n='+n+'</small></button></td>'
      }).join('')+'</tr>'
    }).join(''):'<tr><td colspan="'+(columns.length+1)+'" class="loading">沒有符合目前條件的股票；可調整搜尋、穩定性或最低配對數。</td></tr>';
    const matched=shown.filter(r=>valid(rowValue(r,key))),st=shown.filter(r=>getCell(r.code,key)[6]===true).length;
    const keyLabel=metricById(key)?.label||({code:'代號',post:'後7日平均（原始）',excessPost:'後7日平均（超額）'}[key]||key);
    el('hmStatus').textContent='顯示 '+shown.length+' / '+meta.stockCount+' 檔 · '+labels[reg]+' · '+labels[timing]+' × '+labels[outcome]+' · '+columns.length+' 指標。'+(reg==='all'?'':'此情境僅 '+new Set(meta.symbols.flatMap(r=>eventSubset(r).map(e=>e.month))).size+' 個結算月份，僅供探索。');
    let values=shown.map(r=>getCell(r.code,key)).filter(renderedCell),pos=values.filter(c=>c[0]>0).length,neg=values.filter(c=>c[0]<0).length;
    el('hmCards').innerHTML='<div class="metric"><span>目前顯示</span><b>'+shown.length+' 檔</b><small>'+esc(labels[reg])+' · 普通股</small></div><div class="metric"><span>'+esc(keyLabel)+' · 有效配對股</span><b>'+matched.length+' 檔</b><small>'+(metricById(key)?'正相關 '+pos+' · 負相關 '+neg:'排序欄有值')+'</small></div><div class="metric"><span>全年探索門檻</span><b>'+(reg==='all'&&metricById(key)?st+' 檔':'—')+'</b><small>'+(reg==='all'?'同向且樣本足夠，不是預測證明':'分行情不授予全年門檻')+'</small></div>';
    if(!selectedCode||!shown.some(r=>r.code===selectedCode)){selectedCode=shown[0]?.code||null;selectedMonth=null;}
    if(selectedCode)renderDetail(false);else clearDetail();
  }
  function clearDetail(){++detailToken;el('hmDetailTitle').textContent='個股研究卡';el('hmSummary').textContent='無符合股票。';el('hmDetailControls').hidden=true;el('hmDetailData').innerHTML='';el('hmDetailLinks').innerHTML=''}
  function spark(values,dates,unit,name){
    const finite=values.filter(valid);if(!finite.length)return '<div class="loading">本月份沒有足夠的配對資料。</div>';
    let low=Math.min(...finite,0),high=Math.max(...finite,0);if(low===high){high+=1;low-=1;}const margin=(high-low)*.10;low-=margin;high+=margin;
    const W=650,H=205,L=56,R=12,T=15,B=32,X=i=>L+i*(W-L-R)/14,Y=v=>T+(high-v)*(H-T-B)/(high-low);
    let path='',prev=false,s='<svg viewBox="0 0 '+W+' '+H+'" role="img" aria-label="'+esc(name)+'"><rect x="'+(X(7)-(X(1)-X(0))/2)+'" y="'+T+'" width="'+(X(1)-X(0))+'" height="'+(H-T-B)+'" fill="#493d28" opacity=".52"/>';
    for(let k=0;k<=3;k++){let v=low+k*(high-low)/3,y=Y(v);s+='<line x1="'+L+'" x2="'+(W-R)+'" y1="'+y+'" y2="'+y+'" stroke="#304261"/><text x="'+(L-5)+'" y="'+(y+4)+'" text-anchor="end" fill="#bfcee0" font-size="11">'+esc(fmt(v))+'</text>'}
    values.forEach((v,i)=>{if(!valid(v)){prev=false;return}path+=(prev?' L':' M')+X(i).toFixed(2)+' '+Y(v).toFixed(2);prev=true});
    s+='<line x1="'+L+'" x2="'+(W-R)+'" y1="'+Y(0)+'" y2="'+Y(0)+'" stroke="#8293aa" stroke-dasharray="3 4"/><path d="'+esc(path)+'" stroke="#8ce4d1" stroke-width="2.3" fill="none"/>';
    for(let i=0;i<15;i++){if(i%2===0||i===7)s+='<text x="'+X(i)+'" y="'+(H-8)+'" text-anchor="middle" font-size="10" fill="'+(i===7?'#e5b56d':'#bfcee0')+'">'+(i===7?'D0':i<7?'D'+(i-7):'D+'+(i-7))+'</text>';let v=values[i];if(valid(v))s+='<circle cx="'+X(i)+'" cy="'+Y(v)+'" r="3" fill="'+(v<0?'#63d7a5':v>0?'#ff777d':'#cbd4e7')+'"><title>'+esc(dates[i]+' '+signed(v,3)+' '+unit)+'</title></circle>'}
    return s+'</svg>';
  }
  function card(title,value,small){return '<div class="metric"><span>'+esc(title)+'</span><b>'+esc(value)+'</b><small>'+esc(small)+'</small></div>'}
  function renderDetail(scroll){
    const r=meta.symbols.find(x=>x.code===selectedCode);if(!r)return clearDetail();
    const events=eventSubset(r),reg=el('hmRegime').value,m=metricById(selectedFactor)||columns[0]||meta.metricOrder[0],c=getCell(r.code,m.id);
    selectedFactor=m.id;el('hmDetailFactor').value=m.id;
    if(!events.some(e=>e.month===selectedMonth))selectedMonth=events[events.length-1]?.month;
    el('hmMonth').innerHTML=events.map(e=>'<option value="'+esc(e.month)+'">'+esc(e.month.slice(0,4)+'/'+e.month.slice(4)+' · '+labels[e.regime])+'</option>').join('');el('hmMonth').value=selectedMonth||'';
    el('hmDetailTitle').textContent=r.code+' '+r.name+'｜個股研究卡';
    el('hmDetailLinks').innerHTML=sourceLink('https://fubon-ebrokerdj.fbs.com.tw/z/zc/zcw/zcw1_'+encodeURIComponent(r.code)+'.djhtm','富邦個股 K 線');
    el('hmDetailControls').hidden=false;
    const v=renderedCell(c)?signed(c[0],3):'—',raw=eventAverage(r,'post'),ex=eventAverage(r,'excessPost');
    const halves=reg==='all'?'上半年 '+signed(c[2])+'（n='+String(c[4]||0)+'）｜下半年 '+signed(c[3])+'（n='+String(c[5]||0)+'）':'行情限定，不授予全年探索標籤';
    el('hmSummary').className='';
    const strong=meta.metricOrder.map(k=>({k,c:getCell(r.code,k.id)})).filter(x=>renderedCell(x.c)&&x.c[6]).sort((a,b)=>Math.abs(b.c[0])-Math.abs(a.c[0]));
    el('hmSummary').innerHTML='<div class="hm-research-grid">'+card(m.label+' ρ',v,'有效 n='+c[1]+(c[6]?' · ✦ 全年探索門檻':''))+card('結算後7日平均',ret(raw),events.length+' 個結算月（當前行情）')+card('後7日大盤超額',ret(ex),'百分點 · 非因果估計')+'</div><p class="description">'+esc(halves)+'</p><p class="description"><strong>全年探索標籤：</strong>'+esc(reg==='all'?(strong.length?strong.map(({k,c})=>k.label+' '+signed(c[0])).join(' ｜ '):'沒有指標通過門檻，或資料不足'):'分行情樣本較少，請回全年檢視標籤。')+'</p><p class="description">'+esc(m.description)+'</p>';
    const token=++detailToken;el('hmDetailData').innerHTML='<p class="description">載入 '+esc(selectedMonth)+' 逐日資料…</p>';
    if(scroll)el('hmDetail').scrollIntoView({behavior:'smooth',block:'start'});
    if(!selectedMonth)return;
    const sel=selectedMonth,code=r.code,factor=m.id;
    json(prefix+'detail-'+sel+'.json').then(d=>{
      if(token!==detailToken||selectedCode!==code||selectedMonth!==sel||selectedFactor!==factor)return;
      const rows=d.rows[code];if(!rows||d.month!==sel||rows.length!==15)throw Error('找不到當月個股資料');
      const fi=d.fieldOrder.indexOf(factor);if(fi<2)throw Error('指標欄位不存在');
      const xs=rows.map(x=>x[fi]),rawret=rows.map(x=>x[0]),marketret=rows.map(x=>x[1]);
      const target=rows.map((_,i)=>{const j=timing==='lead'?i+1:i;if(j>=15)return null;const rr=rawret[j],mm=marketret[j];return !valid(rr)?null:outcome==='excess'?(valid(mm)?rr-mm:null):outcome==='abs'?Math.abs(rr):rr});
      const ylabel=(timing==='lead'?'次交易日':'當日')+labels[outcome];
      const dataRows=d.dates.map((date,i)=>{
        const z=rows[i],j=timing==='lead'?i+1:i,link=d.sources.institutional[date]?.[r.market]?.url,margin=d.sources.margin[date]?.url;
        const links=[sourceLink(d.sources.spotFutures,'價量'),sourceLink(link,'法人'),sourceLink(r.market==='TWSE'?margin:null,'信用'),sourceLink(d.sources.largeTrader.url,'期貨大戶')].filter(Boolean).join(' · ');
        return '<tr><td class="'+(i===7?'event':'')+'">'+esc((i===7?'D0':i<7?'D'+(i-7):'D+'+(i-7))+' · '+date.slice(5))+'</td><td class="'+color(xs[i])+'">'+esc(signed(xs[i],3))+'</td><td class="'+color(target[i])+'">'+esc(ret(target[i]))+'</td><td>'+esc(d.dates[j]?.slice(5)||'—')+'</td><td class="'+color(rawret[i])+'">'+esc(ret(rawret[i]))+'</td><td class="'+color(marketret[i])+'">'+esc(ret(marketret[i]))+'</td><td>'+links+'</td></tr>'
      }).join('');
      const e=events.find(x=>x.month===sel);
      const monthTable=events.map(x=>'<tr><td><button type="button" class="subtle" data-hmmonth="'+esc(x.month)+'">'+esc(x.month)+'</button></td><td>'+esc(labels[x.regime])+'</td><td class="'+color(x.pre)+'">'+esc(ret(x.pre))+'</td><td class="'+color(x.day)+'">'+esc(ret(x.day))+'</td><td class="'+color(x.post)+'">'+esc(ret(x.post))+'</td><td class="'+color(x.excessPost)+'">'+esc(ret(x.excessPost))+'</td></tr>').join('');
      el('hmDetailData').innerHTML='<p class="description">'+esc(sel+'｜'+labels[d.regime]+'｜結算當天 '+d.dates[7]+'｜'+m.label+'（'+m.unit+'）與 '+ylabel+'。')+'</p><div class="hm-plotbox"><div class="chartbox"><h3>'+esc(m.label+'（'+m.unit+'）')+'</h3>'+spark(xs,d.dates,m.unit,m.label+' 逐日圖')+'</div><div class="chartbox"><h3>'+esc(ylabel+'（%）')+'</h3>'+spark(target,d.dates,'%',ylabel+' 逐日圖')+'</div></div><p class="description">上下圖共用訊號日期，尺度各自獨立。金色區塊是 D0；隔日模式時，縱值對應下一個交易日期，D+7 沒有下一日配對。</p><div class="table-wrap"><table><thead><tr><th>訊號日</th><th>'+esc(m.label+' '+m.unit)+'</th><th>'+esc(ylabel+' %')+'</th><th>結果日</th><th>現股同日%</th><th>TAIEX同日%</th><th>原始證據</th></tr></thead><tbody>'+dataRows+'</tbody></table></div><h3 class="hm-subtitle">跨月份結果（點月份切換上方圖表）</h3><div class="table-wrap hm-month-table"><table><thead><tr><th>月份</th><th>行情</th><th>前7日</th><th>D0</th><th>後7日</th><th>大盤超額</th></tr></thead><tbody>'+monthTable+'</tbody></table></div>';
    }).catch(e=>{if(token===detailToken)el('hmDetailData').textContent='逐日資料載入失敗：'+e.message});
  }
  function download(){
    if(!shown.length)return;
    const h=['股票代號','股票名稱','市場','行情','配對時間','衡量股價','結算月份數',...columns.flatMap(m=>[m.label+' rho',m.label+' n',m.label+' 全年探索門檻'])];
    const data=shown.map(r=>[r.code,r.name,r.market,labels[el('hmRegime').value],labels[timing],labels[outcome],eventSubset(r).length,...columns.flatMap(m=>{let c=getCell(r.code,m.id);return [renderedCell(c)?c[0]:'',c[1]||0,c[6]===true?'是':c[6]===false?'否':'不適用']})]);
    const q=v=>'"'+String(v??'').replaceAll('"','""')+'"';
    const blob=new Blob(['\ufeff'+[h,...data].map(r=>r.map(q).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='2026個股期貨連動_'+el('hmRegime').value+'_'+timing+'_'+outcome+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
  }
  function switchView(show,updateHash=true){
    el('expiryMonthly').hidden=show;el('expiryHeatmap').hidden=!show;
    for(const [id,on] of [['expiryTabMonthly',!show],['expiryTabHeatmap',show]]){el(id).classList.toggle('active',on);el(id).setAttribute('aria-pressed',String(on))}
    if(updateHash)try{history.replaceState(null,'',show?'#heatmap':location.pathname+location.search)}catch{}
    if(show&&(!initialized||!matrix)){initialized=true;loadMatrix()}
  }
  el('expiryTabMonthly').addEventListener('click',()=>switchView(false));el('expiryTabHeatmap').addEventListener('click',()=>switchView(true));
  window.addEventListener('hashchange',()=>switchView(location.hash==='#heatmap',false));
  el('hmTiming').addEventListener('click',e=>{const b=e.target.closest('[data-mode]');if(b&&timing!==b.dataset.mode){timing=b.dataset.mode;setSegments('hmTiming',timing);loadMatrix()}});
  el('hmOutcome').addEventListener('click',e=>{const b=e.target.closest('[data-mode]');if(b&&outcome!==b.dataset.mode){outcome=b.dataset.mode;setSegments('hmOutcome',outcome);loadMatrix()}});
  el('hmRegime').addEventListener('change',()=>{selectedMonth=null;loadMatrix()});
  el('hmGroup').addEventListener('change',()=>{if(meta){updateOptions();render()}});
  for(const id of ['hmSearch','hmMarket','hmSort','hmDirection','hmMin','hmStable'])el(id).addEventListener(id==='hmSearch'?'input':'change',render);
  el('hmHead').addEventListener('click',e=>{const m=e.target.closest('[data-hmsort]')?.dataset.hmsort;if(m){if(el('hmSort').value===m){el('hmDirection').value=el('hmDirection').value==='desc'?'asc':'desc'}else{el('hmSort').value=m;el('hmDirection').value='abs'}render()}});
  el('hmBody').addEventListener('click',e=>{const b=e.target.closest('[data-hmstock]');if(b){const changed=selectedCode!==b.dataset.hmstock;selectedCode=b.dataset.hmstock;if(changed)selectedMonth=null;selectedFactor=b.dataset.hmfactor||metricById(el('hmSort').value)?.id||'market';for(const row of el('hmBody').querySelectorAll('tr'))row.classList.toggle('selected',row.querySelector('[data-hmstock]')?.dataset.hmstock===selectedCode);renderDetail(true)}});
  el('hmMonth').addEventListener('change',()=>{selectedMonth=el('hmMonth').value;renderDetail(false)});el('hmDetailFactor').addEventListener('change',()=>{selectedFactor=el('hmDetailFactor').value;renderDetail(false)});
  el('hmDetailData').addEventListener('click',e=>{const m=e.target.closest('[data-hmmonth]')?.dataset.hmmonth;if(m){selectedMonth=m;renderDetail(true)}});
  el('hmOpenMonthly').addEventListener('click',()=>{if(!selectedCode||!selectedMonth)return;switchView(false);el('search').value=selectedCode;el('market').value='stock';const b=el('monthStrip').querySelector('[data-month="'+selectedMonth+'"]');if(b)b.click();else el('search').dispatchEvent(new Event('input',{bubbles:true}));el('listTitle').scrollIntoView({behavior:'smooth',block:'start'})});
  el('hmReset').addEventListener('click',()=>{el('hmSearch').value='';el('hmMarket').value='all';el('hmRegime').value='all';el('hmGroup').value='core';el('hmDirection').value='abs';el('hmMin').value='0';el('hmStable').checked=false;timing='same';outcome='raw';setSegments('hmTiming',timing);setSegments('hmOutcome',outcome);if(meta){updateOptions();el('hmSort').value='market'}selectedCode=null;selectedMonth=null;loadMatrix()});
  el('hmDownload').addEventListener('click',download);
  if(location.hash==='#heatmap')switchView(true,false);
})();
