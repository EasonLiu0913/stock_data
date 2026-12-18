'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {generateKeyPairSync,createHash,sign}=require('node:crypto');
const {canonical,verifySignedAuthorization}=require('../scripts/verify_delayed_publication_authorization');
const keys=generateKeyPairSync('ed25519'),other=generateKeyPairSync('ed25519');
const pem=keys.publicKey.export({type:'spki',format:'pem'});
const digest=(s)=>createHash('sha256').update(s).digest('hex');
function fixture(){
 const binding={forecast_date:'20261218',base_trade_date:'20261217',version:'v1',source_commit:'a'.repeat(40),manifest_hash:digest('manifest'),readiness_hash:digest('readiness'),environment_hash:digest('environment'),input_closure_sha256:digest('closure')};
 const a={...binding,reports_sha256:digest('reports'),downstream_sha256:digest('downstream'),pre_cutoff_anchor:'b'.repeat(40),decision_cutoff:'2026-12-18T09:00:00+08:00',authorized_at:'2026-12-18T11:00:00+08:00',authority_key_id:digest(keys.publicKey.export({type:'spki',format:'der'})),full_model_input_closure_verified:true,downstream_input_closure_verified:true,prediction_allowed:true};
 a.signature=sign(null,canonical(a),keys.privateKey).toString('base64');
 return {authorization:a,binding,publicKey:pem,expectedReportsSha256:a.reports_sha256,expectedDownstreamSha256:a.downstream_sha256,now:Date.parse('2026-12-18T12:00:00+08:00')};
}
test('valid signed authorization binds exact outputs',()=>assert.equal(verifySignedAuthorization(fixture()),true));
for(const [name,mutate] of [
 ['no trusted key',f=>delete f.publicKey],
 ['wrong trusted key',f=>f.publicKey=other.publicKey.export({type:'spki',format:'pem'})],
 ['changed report bytes',f=>f.expectedReportsSha256=digest('changed')],
 ['changed downstream bytes',f=>f.expectedDownstreamSha256=digest('changed')],
 ['changed manifest binding',f=>f.binding.manifest_hash=digest('changed')],
 ['different version',f=>f.binding.version='v2'],
 ['different source commit',f=>f.binding.source_commit='c'.repeat(40)],
 ['changed anchor',f=>f.authorization.pre_cutoff_anchor='c'.repeat(40)],
 ['false closure',f=>f.authorization.full_model_input_closure_verified=false],
 ['false downstream closure',f=>f.authorization.downstream_input_closure_verified=false],
 ['false prediction allowed',f=>f.authorization.prediction_allowed=false],
 ['future authorization',f=>f.now=Date.parse('2026-12-18T10:00:00+08:00')],
 ['unexpected field',f=>f.authorization.extra=true],
 ['missing signature',f=>delete f.authorization.signature],
 ['invalid signature',f=>f.authorization.signature=Buffer.alloc(64).toString('base64')]
])test('rejects '+name,()=>{const f=fixture();mutate(f);assert.equal(verifySignedAuthorization(f),false)});
