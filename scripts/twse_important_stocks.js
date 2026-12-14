'use strict';
// Shared same-day TWSE turnover ranking; not a market-cap ranking.
const SENTINELS=['1101','2330','2317','2882'];
function rankImportantStocks({date,market}){
 const reject=reason=>({ok:false,reason});
 if(!/^20\d{6}$/.test(date)||market?.date!==date||market.stat!=='OK')return reject('missing_or_wrong_date_official_market');
 const t=market.tables?.find(t=>t.fields?.includes('證券代號')&&t.fields?.includes('成交金額'));
 if(!t||!Array.isArray(t.data))return reject('missing_official_turnover_table');
 const codeIdx=t.fields.indexOf('證券代號'),moneyIdx=t.fields.indexOf('成交金額');
 const ordinary=t.data.filter(r=>/^[1-9]\d{3}$/.test(String(r[codeIdx])));
 const seen=new Set(),rank=[];
 for(const r of ordinary){
  const code=String(r[codeIdx]),raw=String(r[moneyIdx]).replaceAll(',','');
  if(seen.has(code)||!/^\d+$/.test(raw))return reject('invalid_official_rank_rows');
  seen.add(code);rank.push({code,amount:Number(raw)});
 }
 if(rank.length<900)return reject('insufficient_official_universe');
 rank.sort((a,b)=>b.amount-a.amount||a.code.localeCompare(b.code));
 const core=[...new Set([...SENTINELS,...rank.slice(0,50).map(r=>r.code)])];
 const important=[...new Set([...core,...rank.slice(0,200).map(r=>r.code)])];
 return {ok:true,core,important};
}
module.exports={rankImportantStocks};
