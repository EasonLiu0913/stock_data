'use strict';
// Only authoritative current deployment evidence can permit skipping.
// This pure module does not contact GitHub or persist deployment receipts.
const SHA256 = /^[a-f0-9]{64}$/;
const SHA40 = /^[a-f0-9]{40}$/;
const validId = value => typeof value === 'string' && /^[1-9][0-9]*$/.test(value);
const validFingerprint = value => value && value.schema_version === 1 &&
  SHA256.test(value.sha256 || '') && Number.isSafeInteger(value.files) &&
  value.files > 0 && Number.isSafeInteger(value.bytes) && value.bytes >= 0;
const sameFingerprint = (a,b) => validFingerprint(a) && validFingerprint(b) &&
  a.sha256 === b.sha256 && a.files === b.files && a.bytes === b.bytes;
function validEvidence(e) {
  return e && validId(e.deployment_id) && validId(e.run_id) &&
    validId(e.run_attempt) && typeof e.repository === 'string' &&
    /^[^/\s]+\/[^/\s]+$/.test(e.repository) &&
    e.environment === 'github-pages' && SHA40.test(e.source_commit || '') &&
    e.state === 'success';
}
function sameDeployment(a,b) {
  return validEvidence(a) && validEvidence(b) &&
    ['deployment_id','run_id','run_attempt','repository','environment','source_commit']
      .every(key => a[key] === b[key]);
}
function createReceipt(fingerprint, evidence) {
  if (!validFingerprint(fingerprint) || !validEvidence(evidence))
    throw new Error('Verified successful deployment evidence required');
  return {schema_version:1, fingerprint:{...fingerprint}, evidence:{...evidence}};
}
function decideDeployment({fingerprint, receipt, currentDeployment, force=false}={}) {
  if (!validFingerprint(fingerprint)) throw new Error('Invalid current publication fingerprint');
  if (force) return {status:'DEPLOY_REQUIRED',reason:'forced'};
  if (!receipt || receipt.schema_version !== 1 ||
      !validFingerprint(receipt.fingerprint) || !validEvidence(receipt.evidence))
    return {status:'DEPLOY_REQUIRED',reason:'receipt_missing_or_invalid'};
  if (!sameFingerprint(fingerprint,receipt.fingerprint))
    return {status:'DEPLOY_REQUIRED',reason:'content_changed'};
  if (!currentDeployment || !sameDeployment(receipt.evidence,currentDeployment))
    return {status:'DEPLOY_REQUIRED',reason:'current_deployment_unverified'};
  return {status:'SKIP_UNCHANGED',reason:'verified_current_deployment'};
}
module.exports={validFingerprint,sameFingerprint,validEvidence,sameDeployment,createReceipt,decideDeployment};
