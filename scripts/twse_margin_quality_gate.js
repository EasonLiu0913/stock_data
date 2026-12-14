'use strict';
const {rankImportantStocks}=require('./twse_important_stocks');
function evaluateMarginQuality({date,market,records,excludedCodes,financingAmount,numerator}){
 const included=records.filter(r=>r.marginBalanceLots>0&&!excludedCodes.has(r.code));
 const missing=included.filter(r=>!Number.isFinite(r.valuationPrice)||r.valuationPrice<=0);
 const missingCodes=new Set(missing.map(r=>r.code));
 const ranking=rankImportantStocks({date,market});
 const coverage=included.length?(included.length-missing.length)/included.length:0;
 const coreMissing=ranking.ok?ranking.core.filter(c=>missingCodes.has(c)):[];
 const important=ranking.ok?included.filter(r=>ranking.important.includes(r.code)):[];
 const importantMissing=important.filter(r=>missingCodes.has(r.code)).map(r=>r.code);
 const importantCoverage=important.length?(important.length-importantMissing.length)/important.length:1;
 const valid=Number.isFinite(financingAmount)&&financingAmount>0&&Number.isFinite(numerator)&&numerator>=0&&included.length>0;
 const complete=valid&&missing.length===0;
 const acceptable=valid&&ranking.ok&&coverage>=.95&&coreMissing.length===0&&importantCoverage>=.98;
 const valuationStatus=complete?'COMPLETE':acceptable?'ACCEPTABLE_PARTIAL':'PARTIAL';
 return {valuationStatus,coverage,importantCoverage,coreMissing,importantMissing,rankingVerified:ranking.ok,rankingReason:ranking.reason??null,includedCount:included.length,unresolvedIncludedPriceCount:missing.length,missingMarginLots:missing.reduce((s,r)=>s+r.marginBalanceLots,0),financingAmountCoverage:null,observedRatioLowerBound:valid?numerator/financingAmount*100:null,ratioKind:complete?'EXACT':acceptable?'LOWER_BOUND':'UNAVAILABLE'};
}
module.exports={evaluateMarginQuality};
