'use strict';
// Read-only discovery. A GitHub environment deployment SHA may identify the
// triggering commit rather than the checked-out publication tree. Never infer
// source_commit or run_attempt from this API alone.
async function readLatestDeployment({repository,token,fetchImpl=globalThis.fetch}={}) {
  if (typeof repository !== 'string' || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository))
    throw new Error('Invalid repository');
  if (!token) return {status:'UNVERIFIED',reason:'missing_token'};
  const base='https://api.github.com/repos/'+repository;
  async function get(suffix) {
    const response=await fetchImpl(base+suffix,{
      headers:{Accept:'application/vnd.github+json',Authorization:'Bearer '+token,'X-GitHub-Api-Version':'2022-11-28'},
      redirect:'error',signal:AbortSignal.timeout(15000)
    });
    if (!response.ok) throw new Error('HTTP '+response.status);
    return response.json();
  }
  try {
    const rows=await get('/deployments?environment=github-pages&per_page=1');
    if (!Array.isArray(rows)||!rows.length) return {status:'UNVERIFIED',reason:'no_deployment'};
    const deployment=rows[0];
    if (!Number.isSafeInteger(deployment.id)||deployment.id<=0||deployment.environment!=='github-pages')
      return {status:'UNVERIFIED',reason:'invalid_deployment'};
    const statuses=await get('/deployments/'+deployment.id+'/statuses?per_page=1');
    if (!Array.isArray(statuses)||statuses[0]?.state!=='success')
      return {status:'UNVERIFIED',reason:'latest_status_not_success'};
    // Recheck the newest deployment so a concurrent deployment cannot be
    // mistaken for the one just inspected.
    const again=await get('/deployments?environment=github-pages&per_page=1');
    if (!Array.isArray(again)||again[0]?.id!==deployment.id)
      return {status:'UNVERIFIED',reason:'deployment_changed'};
    return {status:'OBSERVED_SUCCESS',deployment_id:String(deployment.id),
      repository,environment:'github-pages',trigger_sha:deployment.sha||null,
      status_id:statuses[0].id||null,log_url:statuses[0].log_url||null};
  } catch {
    return {status:'UNVERIFIED',reason:'api_unavailable'};
  }
}
module.exports={readLatestDeployment};
