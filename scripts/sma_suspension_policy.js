'use strict';
// Suspension suppresses retry only; it does not make missing SMA a valid row.
function classifySuspendedRetry(item, date, evidence) {
 if (!/^\d{8}$/.test(date) || evidence?.date !== date) return null;
 const code = String(item?.stock ?? '');
 const e = evidence.securities?.[code];
 if (!e || e.code !== code || e.verified !== true || e.status !== 'SUSPENDED') return null;
 if (!/^\d{8}$/.test(e.startDate) || !/^\d{8}$/.test(e.endDate) || e.startDate > date || e.endDate < date) return null;
 try { const u = new URL(e.source); if (u.protocol !== 'https:' || !(u.hostname === 'twse.com.tw' || u.hostname.endsWith('.twse.com.tw'))) return null; } catch { return null; }
 return {startDate:e.startDate,endDate:e.endDate,source:e.source,reason:e.reason};
}
module.exports = {classifySuspendedRetry};

// A listing-date upper bound is conservative: trading sessions cannot exceed calendar days.
// Never suppress missing OHLCV, unknown evidence, or a potentially available SMA5.
function classifyListingRetry(item, date, evidence) {
 const parse = v => {
  if (typeof v !== 'string' || !/^20\d{6}$/.test(v)) return null;
  const iso = v.slice(0,4)+'-'+v.slice(4,6)+'-'+v.slice(6,8);
  const ms = Date.parse(iso+'T00:00:00Z');
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0,10)===iso ? ms : null;
 };
 const target = parse(date);
 const code = String(item?.stock ?? '');
 const e = evidence?.securities?.[code];
 if (target===null || evidence?.date!==date || !e || e.code!==code || e.verified!==true || e.market!=='TWSE') return null;
 const listing = parse(e.listingDate);
 if (listing===null) return null;
 try { const u=new URL(e.source); if(u.protocol!=='https:' || u.hostname!=='isin.twse.com.tw') return null; } catch { return null; }
 if (listing>target) return {status:'NOT_YET_LISTED',listingDate:e.listingDate,source:e.source};
 const maxSessions=Math.floor((target-listing)/86400000)+1;
 if (maxSessions>=5 || item.error!=='缺少必要欄位: SMA*') return null;
 return {status:'INSUFFICIENT_TRADING_HISTORY',listingDate:e.listingDate,maxSessions,source:e.source};
}
module.exports.classifyListingRetry = classifyListingRetry;
