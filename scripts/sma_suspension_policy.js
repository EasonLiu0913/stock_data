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
