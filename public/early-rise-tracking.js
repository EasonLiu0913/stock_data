'use strict';
(function(){
  const root=document.getElementById('three-day-tracking');if(!root)return;
  const $=id=>document.getElementById(id),fmt=new Intl.NumberFormat('zh-TW',{maximumFractionDigits:0}),priceFmt=new Intl.NumberFormat('zh-TW',{minimumFractionDigits:2,maximumFractionDigits:2});
  const money=v=>Number.isFinite(v)?fmt.format(Math.round(v)):'-',signed=v=>Number.isFinite(v)?(v>0?'+':'')+money(v):'-',pct=v=>Number.isFinite(v)?(v>0?'+':'')+v.toFixed(2)+'%':'-',price=v=>Number.isFinite(v)?priceFmt.format(v):'-';
  const day=d=>/^20\d{6}$/.test(d||'')?d.slice(0,4)+'/'+d.slice(4,6)+'/'+d.slice(6):'-';
  const short=d=>/^20\d{6}$/.test(d||'')?d.slice(4,6)+'/'+d.slice(6):'-';
  const color=v=>Number.isFinite(v)&&v!==0?(v>0?'up':'down'):'';
  function el(tag,text,cls){const x=document.createElement(tag);if(text!=null)x.textContent=text;if(cls)x.className=cls;return x;}
  function quoteLink(source){if(!source||source.status!=='ready'||!/^data_twse_mi_index\/20\d{6}_twse_mi_index\.json$/.test(source.path)||!/^[a-f0-9]{40}$/.test(source.commit))return null;const a=el('a',short(source.date)+' 行情');a.href='https://github.com/EasonLiu0913/stock_data/blob/'+source.commit+'/'+source.path;a.target='_blank';a.rel='noopener noreferrer';return a;}
  function stockLink(row){const a=el('a',row.code+' '+row.name);a.href='https://fubon-ebrokerdj.fbs.com.tw/z/zc/zcw/zcw1_'+encodeURIComponent(row.code)+'.djhtm';a.target='_blank';a.rel='noopener noreferrer';return a;}
  const statuses={not_due:'尚未到期',awaiting_data:'等待行情入庫',entry_unavailable:'無有效買入價',no_close:'缺少有效收盤',reference_unverified:'參考價不一致／待驗證',ready:'已完成',no_selection:'未勾選',empty:'無股票',incomplete:'尚未完整'};
  const status=s=>statuses[s]||'待驗證';
  function resultCell(t){const d=el('div',null,'tracking-day-value');d.append(el('strong',price(t.close)),el('span',pct(t.price_change_pct),color(t.price_change_pct)),el('strong',t.valuation?signed(t.valuation.net)+' 元':'-',color(t.valuation?.net)+' tracking-net'));if(!t.valuation)d.append(el('small',status(t.status),'muted'));return d;}
  function feesDetail(row){const d=el('details',null,'tracking-fees'),s=el('summary','費稅明細');d.append(s);for(const [i,t] of row.track.entries()){const v=t.valuation;d.append(el('div','第'+(i+1)+'日：手續費 '+money(v?.fees)+' 元、稅 '+money(v?.tax)+' 元、淨報酬 '+pct(v?.net_return_pct),'muted'));}return d;}
  function summaryCard(s,i){const div=el('div',null,'tracking-summary'+(i===2?' final-day':''));
    const h=el('div',null,'tracking-summary-head');h.append(el('strong','第'+(i+1)+'日 · '+short(s.date)),el('span',s.status==='no_selection'?status(s.status):s.complete?'已完成':status(s.status),'badge'));div.append(h);
    div.append(el('strong',s.complete?signed(s.net)+' 元':'-','tracking-total '+color(s.net)),el('strong',pct(s.net_return_pct),'tracking-return '+color(s.net_return_pct)),el('small',s.status==='no_selection'?'未勾選股票':s.complete?'獲利 '+s.wins+'/'+s.total+' 檔':'已取得 '+s.covered+'/'+s.total+' 檔','muted'));
    const detail=el('dl',null,'tracking-metrics');for(const [k,v] of [['投入成本',money(s.cost)],['持股市值',money(s.market_value)],['手續費',money(s.fees)],['交易稅',money(s.tax)],['淨損益',signed(s.net)]]){detail.append(el('dt',k),el('dd',v==='-'?v:v+' 元'));}div.append(detail);return div;
  }
  let data;
  const batchSelections=new Map();
  function selectedSummary(b,selected){
    const rows=b.rows.filter(r=>selected.has(r.code));
    if(rows.length===0)return b.summary.map(s=>({...s,complete:true,status:'no_selection',covered:0,total:0,cost:0,market_value:0,fees:0,tax:0,net:0,net_return_pct:0,wins:0}));
    if(rows.length===b.rows.length)return b.summary;
    const cost=rows.every(r=>Number.isFinite(r.entry_cost))?rows.reduce((n,r)=>n+r.entry_cost,0):null;
    return b.summary.map((s,i)=>{
      const vals=rows.map(r=>r.track[i]?.valuation).filter(v=>v&&['market_value','fees','tax','net'].every(k=>Number.isFinite(v[k])));
      const complete=vals.length===rows.length&&Number.isFinite(cost)&&cost>0;
      const sum=k=>vals.reduce((n,v)=>n+v[k],0);
      const net=complete?sum('net'):null;
      return {...s,complete,covered:vals.length,total:rows.length,status:complete?'ready':s.status==='not_due'?'not_due':'incomplete',cost,market_value:complete?sum('market_value'):null,fees:complete?sum('fees'):null,tax:complete?sum('tax'):null,net,net_return_pct:complete?100*net/cost:null,wins:complete?vals.filter(v=>v.net>0).length:null};
    });
  }
  function render(){const b=data.batches.find(x=>x.entry_date===$('trackBatch').value);if(!b)return;
    $('trackMeta').textContent='訊號基準 '+day(b.base_date)+'｜買入批次 '+day(b.entry_date)+'｜'+b.rows.length+' 檔・每檔1張';
    const msg=b.provenance==='pinned_deployment_replay'?'原部署版本重播：原始發布壓縮檔已到期，以當時固定Commit重播，日誌涵蓋數完全一致；非原始JSON位元組。':b.late?'此名單於買入日開盤後才封存，僅供事後研究；不得視為盤前可用的原始訊號。':b.provenance==='observed_original'?'原始歷史批次：依已確認的三檔清單固定封存，未重新選股。':'首次封存的預設清單；其後不因當日清單更新而改變。';
    $('trackNotice').textContent=msg+' '+(b.selection?.description||'');
    $('trackProof').replaceChildren(el('span','行情證據：'));
    for(const s of b.quote_sources){const a=quoteLink(s);if(a){$('trackProof').append(a,document.createTextNode('　'));}}
    const head=el('tr');for(const [i,label] of ['股票','買入價',...b.dates.map((d,i)=>'第'+(i+1)+'日 '+short(d)),'費稅'].entries()){const th=el('th',label,i===0?'left':i===4?'final-day':'');head.append(th);}$('trackHead').replaceChildren(head);
    const list=[],cards=[],controls=new Map();
    if(!batchSelections.has(b.entry_date))batchSelections.set(b.entry_date,new Set(b.rows.map(r=>r.code)));
    const selected=batchSelections.get(b.entry_date),all=$('trackAll');
    function refreshSummary(){
      for(const [code,inputs] of controls)for(const input of inputs)input.checked=selected.has(code);
      all.checked=b.rows.length>0&&selected.size===b.rows.length;
      all.indeterminate=selected.size>0&&selected.size<b.rows.length;
      all.disabled=b.rows.length===0;
      $('trackSelectedCount').textContent='已勾選 '+selected.size+' / '+b.rows.length+' 檔'+(selected.size===0?'｜整體績效為0':selected.size===b.rows.length?'｜整體績效：全部股票':'｜整體績效：僅勾選股票');
      $('trackSummary').replaceChildren(...selectedSummary(b,selected).map(summaryCard));
    }
    function stockName(row){
      const wrap=el('div',null,'tracking-stock-name'),label=el('label',null,'tracking-check-label'),input=el('input',null,'tracking-checkbox');
      input.type='checkbox';input.checked=selected.has(row.code);input.setAttribute('aria-label','選擇 '+row.code+' '+row.name);
      if(!controls.has(row.code))controls.set(row.code,[]);controls.get(row.code).push(input);
      input.addEventListener('change',()=>{if(input.checked)selected.add(row.code);else selected.delete(row.code);refreshSummary();});
      label.append(input);wrap.append(label,stockLink(row));return wrap;
    }
    for(const row of b.rows){const tr=el('tr'),name=el('td',null,'left');name.append(stockName(row));tr.append(name,el('td',price(row.open)));
      for(const [i,t] of row.track.entries()){const td=el('td',null,i===2?'final-day':'');td.append(resultCell(t));tr.append(td);}const td=el('td');td.append(feesDetail(row));tr.append(td);list.push(tr);
      const card=el('article',null,'candidate tracking-stock');const title=el('header');title.append(stockName(row),el('span','買入 '+price(row.open),'badge'));card.append(title);
      const grid=el('div',null,'tracking-stock-grid');for(const [i,t] of row.track.entries()){const box=el('div',null,i===2?'final-day':'');box.append(el('small','第'+(i+1)+'日 '+short(t.date),'muted'),resultCell(t));grid.append(box);}card.append(grid,feesDetail(row));cards.push(card);
    }
    if(!list.length){const tr=el('tr'),td=el('td','該批次沒有符合預設條件的股票。','empty');td.colSpan=6;tr.append(td);list.push(tr);cards.push(el('p','該批次沒有符合預設條件的股票。','empty'));}
    $('trackBody').replaceChildren(...list);$('trackCards').replaceChildren(...cards);
    all.onchange=()=>{selected.clear();if(all.checked)for(const row of b.rows)selected.add(row.code);refreshSummary();};
    refreshSummary();
    $('trackSource').textContent='首次保存 '+(b.captured_at?new Date(b.captured_at).toLocaleString('zh-TW',{timeZone:'Asia/Taipei',hour12:false}):'-')+'（台灣）｜資料更新日 '+day(data.as_of);
    if(b.original_deployment?.job_url&&/^https:\/\/github\.com\/EasonLiu0913\/stock_data\/actions\/runs\/\d+\/job\/\d+$/.test(b.original_deployment.job_url)){const a=el('a','｜原部署成功日誌');a.href=b.original_deployment.job_url;a.target='_blank';a.rel='noopener noreferrer';$('trackSource').append(a);}
    if(b.source_commit&&/^[a-f0-9]{40}$/.test(b.source_commit)){const a=el('a','｜訊號來源 '+b.source_commit.slice(0,7));a.href='https://github.com/EasonLiu0913/stock_data/commit/'+b.source_commit;a.target='_blank';a.rel='noopener noreferrer';$('trackSource').append(a);}
  }
  function init(d){if(d.schema_version!==1||!Array.isArray(d.batches))throw Error('資料格式異常');data=d;if(!d.batches.length){$('trackNotice').textContent='尚無封存批次。';return;}
    const sel=$('trackBatch');sel.replaceChildren(...d.batches.map(b=>{const o=el('option',day(b.entry_date)+'｜'+b.rows.length+'檔'+(b.provenance==='pinned_deployment_replay'?'（原部署重播）':b.late?'（晚到、研究用）':''));o.value=b.entry_date;return o;}));
    const requested=new URLSearchParams(location.search).get('batch');sel.value=d.batches.some(b=>b.entry_date===requested)?requested:(d.batches.find(b=>!b.late)||d.batches[0]).entry_date;
    sel.addEventListener('change',render);$('trackContent').hidden=false;render();
  }
  fetch('./early-rise-tracking-data.json',{cache:'no-store'}).then(r=>{if(!r.ok)throw Error('HTTP '+r.status);return r.json();}).then(init).catch(e=>{$('trackNotice').textContent='暫時無法載入三日追蹤資料：'+e.message;});
})();
