'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {getTradingDayStatus} = require('./lib/twse_trading_day');
const ROOT = path.resolve(__dirname, '..');
const MIS = 'https://mis.twse.com.tw/stock/data/all_etf.txt';
const T86 = 'https://www.twse.com.tw/rwd/zh/fund/T86';
const PORTFOLIO_BASE='https://raw.githubusercontent.com/SheenArtem/TWActiveETFCrawler/main/docs/';
const number = v => {
  if (v == null || typeof v === 'boolean' || !/^[+-]?\d+(?:\.\d+)?$/.test(String(v).replaceAll(',','').trim())) return null;
  const n=Number(String(v).replaceAll(',','')); return Number.isFinite(n)?n:null;
};
const dateOk = d => /^20\d{6}$/.test(d);
const read = p => JSON.parse(fs.readFileSync(p,'utf8'));
const write = (p,x) => {fs.mkdirSync(path.dirname(p),{recursive:true}); fs.writeFileSync(p,JSON.stringify(x,null,2)+'\n');};
const prev = d => {
  const x=new Date(Date.UTC(+d.slice(0,4),+d.slice(4,6)-1,+d.slice(6,8)));
  for(let i=0;i<15;i++){
    x.setUTCDate(x.getUTCDate()-1);
    const s=x.toISOString().slice(0,10).replaceAll('-',''),status=getTradingDayStatus(s);
    if(!status.calendarCovered) throw Error('Calendar not covered: '+s);
    if(status.isTradingDay) return s;
  }
  throw Error('Previous trading day not found');
};
function normalizeMIS(payload, date, foreign) {
  if(!dateOk(date) || !Array.isArray(payload.a1)) throw Error('Invalid MIS payload');
  const funds=[],seen=new Set();
  for(const group of payload.a1) for(const row of group.msgArray||[]){
    if(!/^\d{5}A$/.test(row.a)||String(row.k)!=='1'||row.i!==date) continue;
    // T86 confirms the ETF is TWSE-listed. Missing rows are not zero.
    if(!Object.hasOwn(foreign,row.a)) continue;
    if(seen.has(row.a)) throw Error('Duplicate ETF '+row.a);
    seen.add(row.a);
    const units=number(row.c),delta=number(row.d),price=number(row.e),nav=number(row.f),prior=number(row.h);
    if(!(units>0&&Number.isSafeInteger(units)&&Number.isSafeInteger(delta)&&price>0&&nav>0&&prior>0&&units-delta>0)) continue;
    if(!/^\d{2}:\d{2}:\d{2}$/.test(row.j)||row.j<'13:30:00') continue;
    funds.push({code:row.a,name:String(row.b).trim(),units,delta_units:delta,price,
      indicative_nav:nav,prior_final_nav:prior,premium_pct:100*(price/nav-1),
      net_flow_estimate:delta*prior,indicative_assets:units*nav,source_time:row.j,
      foreign_shares:foreign[row.a]});
  }
  // Minimum quality gate and liquid reference funds; do not silently publish tiny partial feeds.
  if(funds.length<20||!['00981A','00406A','00403A'].every(c=>funds.some(f=>f.code===c))) throw Error('Incomplete domestic active ETF coverage: '+funds.length);
  return funds.sort((a,b)=>a.code.localeCompare(b.code));
}
function normalizeT86(data,date) {
  if(data.stat!=='OK'||data.date!==date||!Array.isArray(data.data)||!Array.isArray(data.fields)) throw Error('T86 date/schema mismatch');
  const code=data.fields.indexOf('證券代號'),net=data.fields.indexOf('外陸資買賣超股數(不含外資自營商)');
  if(code<0||net<0) throw Error('Missing T86 foreign net field');
  const m={};
  for(const row of data.data) if(/^(?:\d{4}|\d{5}A)$/.test(row[code])){
    const n=number(row[net]);
    if(Number.isSafeInteger(n)){if(Object.hasOwn(m,row[code]))throw Error('Duplicate T86 code');m[row[code]]=n;}
  }
  if(Object.keys(m).length<800||!Object.hasOwn(m,'2330'))throw Error('T86 coverage insufficient');
  return m;
}
// Upstream publishes factual issuer portfolio snapshots under its MIT-licensed project.
// Only use the exact per-fund holding date; upstream report date alone is not enough.
function normalizePortfolio(report,date,allowed) {
  const iso=date.slice(0,4)+'-'+date.slice(4,6)+'-'+date.slice(6);
  if(report.date!==iso||report.report_schema_version!==2||!Array.isArray(report.etf_holdings))throw Error('Portfolio report date/schema mismatch');
  const portfolios={},seen=new Set();
  for(const fund of report.etf_holdings){
    const code=fund.etf_code;
    if(!allowed.includes(code)||fund.data_date!==iso||!Array.isArray(fund.holdings)||!fund.holdings.length)continue;
    if(seen.has(code))throw Error('Duplicate portfolio '+code);seen.add(code);
    const rows=[],ids=new Set();
    let valid=true;
    for(const r of fund.holdings){
      const shares=number(r.lots),weight=number(r.weight);
      if(r.market!=='TW'||!/^\d{4}$/.test(r.stock_code)||ids.has(r.stock_code)||shares===null||shares<0||Math.abs(shares*1000-Math.round(shares*1000))>1e-5||weight===null||weight<0||weight>100){valid=false;break;}
      ids.add(r.stock_code);rows.push({date,symbol:r.stock_code,name:r.stock_name,quantity:Math.round(shares*1000),weightPercent:weight,unit:'股'});
    }
    if(!valid||rows.length<5)continue;
    const sum=rows.reduce((a,r)=>a+r.weightPercent,0);
    if(sum<50||sum>100.5)continue;
    portfolios[code]={etfId:code,source:'SheenArtem/TWActiveETFCrawler (issuer disclosures)',sourceUrl:PORTFOLIO_BASE+'data_'+iso+'.json',summary:{date,totalRows:rows.length,equityRows:rows.length},holdings:rows};
  }
  return {date,source:PORTFOLIO_BASE+'data_'+iso+'.json',portfolios};
}
async function collectPortfolio(date,allowed,get){
  const file=path.join(ROOT,'data_active_etf_flow','portfolios',date+'.json');
  const iso=date.slice(0,4)+'-'+date.slice(4,6)+'-'+date.slice(6);
  try {
    const incoming=normalizePortfolio(await get(PORTFOLIO_BASE+'data_'+iso+'.json'),date,allowed);
    const old=fs.existsSync(file)?read(file):null;
    if(old&&old.date!==date)throw Error('Existing report date mismatch');
    const merged={...incoming,portfolios:{...incoming.portfolios,...old?.portfolios}};
    if(Object.keys(merged.portfolios).length&&(!old||Object.keys(merged.portfolios).length>Object.keys(old.portfolios).length))write(file,merged);
    console.log('Portfolio coverage '+date+': '+Object.keys(merged.portfolios).length);
  }catch(e){console.warn('Portfolio source unavailable '+date+': '+e.message);}
}
function validateHoldings(p,date,code) {
  if(!p||p.etfId!==code||p.summary?.date!==date||!Array.isArray(p.holdings)||p.summary.totalRows!==p.holdings.length)return null;
  const rows=p.holdings.filter(r=>r.unit==='股'),seen=new Set();
  if(rows.length!==p.summary.equityRows||!rows.length)return null;
  for(const r of rows){if(r.date!==date||!r.symbol||seen.has(r.symbol)||!Number.isSafeInteger(r.quantity)||r.quantity<0)return null;seen.add(r.symbol);}
  return rows;
}
function holdingDetail(f,date,previous,p,q,foreign,listed) {
  const now=validateHoldings(p,date,f.code),before=validateHoldings(q,previous,f.code);
  if(!now)return {holding_date:null,previous_holding_date:null,cash_pct:null,cash_amount:null,stocks:null};
  const cash=p.holdings.filter(r=>r.unit==='元'&&r.symbol==='C_NTD'&&r.date===date);
  const amount=cash.length===1?number(cash[0].quantity):null;
  const cashPct=amount!==null&&f.indicative_assets>0?100*amount/f.indicative_assets:null;
  const a=new Map(now.map(r=>[r.symbol,r])),b=new Map((before||[]).map(r=>[r.symbol,r]));
  const stocks=[...new Set([...a.keys(),...b.keys()])].map(code=>{
    const n=a.get(code),o=b.get(code);
    // Absence means zero only when both complete dated snapshots are available.
    return {code,name:(n||o).name,shares:n?.quantity??0,weight_pct:n?.weightPercent??null,
      previous_shares:before?(o?.quantity??0):null,
      delta_shares:before?(n?.quantity??0)-(o?.quantity??0):null,
      listed:Object.hasOwn(listed,code),foreign_shares:Object.hasOwn(listed,code)&&Object.hasOwn(foreign,code)?foreign[code]:null};
  }).sort((a,b)=>(a.delta_shares??0)-(b.delta_shares??0)||a.code.localeCompare(b.code));
  return {holding_date:date,previous_holding_date:before?previous:null,holding_source:p.source??null,stock_weight_pct:now.reduce((sum,r)=>sum+(number(r.weightPercent)??0),0),cash_pct:cashPct,cash_amount:amount,stocks};
}
function build(root=ROOT) {
  const dir=path.join(root,'data_active_etf_flow');
  const dates=fs.readdirSync(dir).filter(n=>/^\d{8}\.json$/.test(n)).sort().slice(-20).reverse();
  if(!dates.length)throw Error('No archived ETF snapshots');
  const listed=read(path.join(root,'data_twse/twse_industry_Stock.json'));
  const data=dates.map(n=>{
    const p=read(path.join(dir,n)),date=n.slice(0,8);
    if(p.date!==date||!Array.isArray(p.funds)||!p.foreign||p.funds.length<20)throw Error('Invalid archive '+n);
    const previous=prev(date);
    const reports={};
    for(const d of [date,previous]){
      const file=path.join(dir,'portfolios',d+'.json');
      if(fs.existsSync(file)){const report=read(file);if(report.date===d)reports[d]=report.portfolios;}
    }
    const get=(code,d)=>{
      for(const file of [path.join(root,'data_pocket',code+'_holdings_'+d+'.json'),path.join(dir,'holdings',code+'_'+d+'.json')]){
        if(fs.existsSync(file))return read(file);
      }
      return reports[d]?.[code]??null;
    };
    const funds=p.funds.map(f=>({...f,...holdingDetail(f,date,previous,get(f.code,date),get(f.code,previous),p.foreign,listed)}));
    return {date,previous_trading_date:previous,observed_at:p.observed_at,funds};
  });
  return {schema_version:1,latest_date:data[0].date,days:data};
}
async function collect(){
  const now=new Date(),parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now);
  const p=Object.fromEntries(parts.map(x=>[x.type,x.value])),today=p.year+p.month+p.day;
  const date=p.hour>='18'&&getTradingDayStatus(today).isTradingDay?today:prev(today);
  const status=getTradingDayStatus(date);
  if(!status.calendarCovered||!status.isTradingDay)throw Error('Unverified trading date '+date);
  const file=path.join(ROOT,'data_active_etf_flow',date+'.json');
  const get=async u=>{const r=await fetch(u,{headers:{'User-Agent':'Mozilla/5.0','Referer':'https://mis.twse.com.tw/stock/'},signal:AbortSignal.timeout(30000)});if(!r.ok)throw Error('HTTP '+r.status);return r.json();};
  let funds;
  if(fs.existsSync(file)){funds=read(file).funds;console.log('Already archived '+date);}
  else {
    const [mis,t86]=await Promise.all([get(MIS),get(T86+'?date='+date+'&selectType=ALL&response=json')]);
    const foreign=normalizeT86(t86,date);funds=normalizeMIS(mis,date,foreign);
    write(file,{schema_version:1,date,observed_at:now.toISOString(),sources:{mis:MIS,t86:T86+'?date='+date+'&selectType=ALL&response=json'},funds,foreign});
    console.log('Archived '+date+' '+funds.length+' funds');
  }
  const allowed=funds.map(f=>f.code);
  await collectPortfolio(date,allowed,get);
  await collectPortfolio(prev(date),allowed,get);
}
if(require.main===module){
  if(process.argv[2]==='collect')collect().catch(e=>{console.error(e);process.exitCode=1;});
  else if(process.argv[2]==='build'&&process.argv[3])fs.writeFileSync(process.argv[3],JSON.stringify(build())+'\n');
  else throw Error('Usage: collect | build OUTPUT');
}
module.exports={normalizeMIS,normalizeT86,normalizePortfolio,holdingDetail,validateHoldings,build,number,prev};
