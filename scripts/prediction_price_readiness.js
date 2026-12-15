'use strict';
function parsePriceNumber(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const cleaned = String(value).replaceAll(',', '').replaceAll('"', '').trim();
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}
function validPriceRow(row) {
  if (!row) return false;
  const {close,open,high,low,volume} = row;
  return [close,open,high,low,volume].every(Number.isFinite) &&
    [close,open,high,low].every(v=>v>0) && volume>=0 &&
    high>=low && high>=open && high>=close && low<=open && low<=close;
}
function priceReadiness(rows, baseDate) {
  const latest = rows.at(-1);
  return {ready: !!latest && latest.date===baseDate && validPriceRow(latest),
    last_price_date: latest?.date ?? null};
}
module.exports = {parsePriceNumber, validPriceRow, priceReadiness};
