'use strict';
const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function renderCandidatePreview({date,base,anchor,versions,strategy}){
 const rows=Object.entries(versions).map(([version,v])=>'<tr><td>'+escape(version)+'</td><td>'+escape(v.report_count)+'</td><td>'+escape(v.original_reports_sha256)+'</td></tr>').join('');
 return '<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><title>延遲預測候選驗證</title><body><h1>延遲預測研究候選</h1><p>僅供驗證，尚未授權發布。不得納入正式績效。</p><p>預測日 '+escape(date)+'｜基準日 '+escape(base)+'</p><p>盤前來源 '+escape(anchor)+'</p><table><thead><tr><th>版本</th><th>報告數</th><th>報告 SHA-256</th></tr></thead><tbody>'+rows+'</tbody></table><p>策略證據 SHA-256 '+escape(strategy.strategy_sha256)+'</p><p>完整 PIT 依賴尚未驗證。</p></body></html>';
}
module.exports={renderCandidatePreview};
