'use strict';
// Independent signature verification for a future delayed-publication authority.
// No trusted key is provisioned by this module; absent trust fails closed.
const {createPublicKey,verify,createHash}=require('node:crypto');
const {parseDate}=require('./lib/twse_trading_day');
const fields=['forecast_date','base_trade_date','version','source_commit','manifest_hash','readiness_hash','environment_hash','input_closure_sha256','reports_sha256','downstream_sha256','pre_cutoff_anchor','decision_cutoff','authorized_at','authority_key_id','full_model_input_closure_verified','downstream_input_closure_verified','prediction_allowed'];
function canonical(a){return Buffer.from(JSON.stringify(Object.fromEntries(fields.map(k=>[k,a[k]]))),'utf8');}
function verifySignedAuthorization({authorization:a,binding,publicKey,expectedReportsSha256,expectedDownstreamSha256,now=Date.now()}){
 try{
  if(!a||!binding||!publicKey||!Number.isFinite(now)||Object.keys(a).length!==fields.length+1||!fields.every(k=>Object.hasOwn(a,k)))return false;
  parseDate(a.forecast_date);parseDate(a.base_trade_date);
  if(a.base_trade_date>=a.forecast_date||!['v1','v2'].includes(a.version))return false;
  const cutoff=Date.parse(a.forecast_date.slice(0,4)+'-'+a.forecast_date.slice(4,6)+'-'+a.forecast_date.slice(6)+'T09:00:00+08:00');
  const authorized=Date.parse(a.authorized_at);
  if(Date.parse(a.decision_cutoff)!==cutoff||!Number.isFinite(authorized)||authorized<cutoff||authorized>now)return false;
  if(!['source_commit','pre_cutoff_anchor'].every(k=>/^[a-f0-9]{40}$/.test(a[k]||'')))return false;
  if(!['manifest_hash','readiness_hash','environment_hash','input_closure_sha256','reports_sha256','downstream_sha256'].every(k=>/^[a-f0-9]{64}$/.test(a[k]||'')))return false;
  if(!['forecast_date','base_trade_date','version','source_commit','manifest_hash','readiness_hash','environment_hash','input_closure_sha256'].every(k=>binding[k]===a[k]))return false;
  if(a.reports_sha256!==expectedReportsSha256||a.downstream_sha256!==expectedDownstreamSha256)return false;
  if(a.full_model_input_closure_verified!==true||a.downstream_input_closure_verified!==true||a.prediction_allowed!==true)return false;
  const key=createPublicKey(publicKey);
  if(key.asymmetricKeyType!=='ed25519')return false;
  if(a.authority_key_id!==createHash('sha256').update(key.export({type:'spki',format:'der'})).digest('hex'))return false;
  if(typeof a.signature!=='string'||!/^[A-Za-z0-9+/]{86}==$/.test(a.signature))return false;
  return verify(null,canonical(a),key,Buffer.from(a.signature,'base64'));
 }catch{return false;}
}
module.exports={canonical,verifySignedAuthorization};
