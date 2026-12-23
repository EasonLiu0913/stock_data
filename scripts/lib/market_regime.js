'use strict';

const REGIMES={bull:'多頭',bear:'空頭',sideways:'震盪／過渡'};
const REGIME_RULE='以訊號日收盤已知的加權指數判定：收盤 > MA20 > MA60 且 MA60 高於 5 個交易日前為多頭；收盤 < MA20 < MA60 且 MA60 低於 5 個交易日前為空頭；其他均為震盪／過渡。至少 65 個有效大盤交易日暖機；不按持有期間或未來報酬分類。';
function classifyMarket(rows){const dates=rows.map(r=>r.date),p=rows.map(r=>r.close),out={};if(new Set(dates).size!==dates.length||dates.some((d,i)=>i&&d<=dates[i-1]))throw Error('market dates not strictly increasing');for(let i=64;i<rows.length;i++){const w=p.slice(i-64,i+1);if(!w.every(x=>Number.isFinite(x)&&x>0))continue;const avg=(a,b)=>p.slice(a,b+1).reduce((s,x)=>s+x,0)/(b-a+1),m20=avg(i-19,i),m60=avg(i-59,i),past=avg(i-64,i-5),c=p[i];out[dates[i]]=c>m20&&m20>m60&&m60>past?'bull':c<m20&&m20<m60&&m60<past?'bear':'sideways';}return out;}

module.exports={REGIMES,REGIME_RULE,classifyMarket};
