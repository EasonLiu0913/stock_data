'use strict';
const {verifyStored}=require('../collect_ctbc_00406a_derivatives');
const FIRST_DATE='20261229';
const WORKFLOW='collect-ctbc-00406a-derivatives.yml';
const snapshotPath=date=>'data_active_etf_flow/derivatives/00406A/'+date+'.json';

// Validate only the archived issuer disclosure, never call the live API in an audit.
function validateSnapshot(p,date){
  try { verifyStored(p,date); } catch(e) { return [e.message]; }
  const errors=[];
  const require=(ok,label)=>{if(!ok)errors.push(label)};
  const finite=Number.isFinite,integer=Number.isSafeInteger,near=(a,b,tol=.015)=>Math.abs(a-b)<=tol;
  const positive=v=>finite(v)&&v>0;
  require(integer(p.assets_twd)&&p.assets_twd>0&&integer(p.units)&&p.units>0&&positive(p.nav_twd)&&near(p.assets_twd/p.units,p.nav_twd,.0051),'NAV／資產／單位數不符');
  require(finite(p.cash_twd)&&p.cash_twd>=0&&p.cash_twd<=p.assets_twd&&finite(p.cash_pct)&&near(p.cash_pct,p.cash_twd*100/p.assets_twd),'現金部位不符');
  require(finite(p.margin_twd)&&p.margin_twd>=0&&p.margin_twd<=p.assets_twd&&finite(p.payables_twd),'保證金／應收付不符');
  require(typeof p.retrieved_at==='string'&&finite(Date.parse(p.retrieved_at)),'缺少取得時間');
  const seen=new Set();
  for(const [kind,rows] of [['FUTURE',p.futures],['OPTION',p.options]]){
    for(const row of rows){
      const key=[row?.code,row?.contract_month,kind==='OPTION'?row?.option_type:kind].join(':');
      require(row&&typeof row.code==='string'&&row.code.length>0&&/^20\d{2}(0[1-9]|1[0-2])$/.test(row.contract_month)&&integer(row.signed_contracts)&&row.signed_contracts!==0&&finite(row.reported_weight_pct)&&Math.sign(row.signed_contracts)===Math.sign(row.reported_weight_pct)&&!seen.has(key),'契約識別、口數、權重或重複列不符');
      seen.add(key);
      if(kind==='FUTURE')require(row?.code==='TX'&&positive(row.settlement_price)&&finite(row.signed_notional_twd)&&near(row.settlement_price*200*row.signed_contracts,row.signed_notional_twd,1)&&near(row.signed_notional_twd*100/p.assets_twd,row.reported_weight_pct),'期貨名目金額不符');
      else require(['C','P'].includes(row?.option_type)&&row.strike===null&&row.execution_premium===null&&row.exact_expiry_date===null,'選擇權類型或未揭露欄位不符');
    }
    const reported=kind==='FUTURE'?p.futures_reported_weight_pct:p.options_reported_weight_pct;
    require(finite(reported)&&near(rows.reduce((sum,r)=>sum+(r?.reported_weight_pct??NaN),0),reported),'合計權重不符');
  }
  return errors;
}
module.exports={FIRST_DATE,WORKFLOW,snapshotPath,validateSnapshot};
