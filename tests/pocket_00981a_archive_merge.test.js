'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const workflow=fs.readFileSync(path.join(__dirname,'../.github/workflows/crawl-pocket-00981a.yml'),'utf8');
const blocks=[...workflow.matchAll(/node - "\$TMP_DIR" <<'NODE'\n([\s\S]*?)\n          NODE/g)].map(m=>m[1].replace(/^ {10}/gm,''));
assert.equal(blocks.length,2,'Test the actual production staging and merge blocks');
const latestH='00981A_holdings_latest.json',latestI='00981A_industry_distribution_latest.json';
const h=d=>'00981A_holdings_'+d+'.json',i=d=>'00981A_industry_distribution_'+d+'.json',u=d=>'00981A_update_'+d+'.json';
function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'pocket-merge-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const remote=path.join(root,'remote'),runner=path.join(root,'runner'),stage=path.join(root,'stage');
  for(const p of [remote,runner])fs.mkdirSync(path.join(p,'data_pocket'),{recursive:true});
  fs.mkdirSync(stage);
  const file=(base,n)=>path.join(base,'data_pocket',n);
  const put=(base,n,v)=>fs.writeFileSync(file(base,n),JSON.stringify(v,null,2));
  const read=(base,n)=>JSON.parse(fs.readFileSync(file(base,n)));
  const snapshot=(date,value)=>({summary:{date},fields:['date','value'],rawData:[[date,value]]});
  const seed=(base,d,k,amount=1)=>{
    const holdings=snapshot(d,amount),industry=snapshot(k,2);
    put(base,h(d),holdings);put(base,i(k),industry);
    put(base,latestH,holdings);put(base,latestI,industry);
    put(base,u(d),{holdings:{file:h(d),dataDate:d},industryDistribution:{file:i(k),dataDate:k}});
    put(base,'files.json',{holdings:[h(d)],industryDistribution:[i(k)],updates:[u(d)],latest:{holdings:latestH,industryDistribution:latestI}});
  };
  const run=(block,cwd,target)=>spawnSync(process.execPath,['-',stage],{cwd,input:blocks[block],encoding:'utf8',env:{...process.env,TARGET:target||''}});
  const prepare=(d,k,amount)=>{seed(runner,d,k,amount);const r=run(0,runner,d);assert.equal(r.status,0,r.stderr);};
  const merge=()=>run(1,remote);
  const ok=()=>{const r=merge();assert.equal(r.status,0,r.stderr);};
  const image=()=>Object.fromEntries(fs.readdirSync(path.join(remote,'data_pocket')).sort().map(n=>[n,fs.readFileSync(file(remote,n),'utf8')]));
  return {remote,runner,stage,file,put,read,seed,prepare,merge,ok,image};
}
test('incremental merge keeps existing history and unrelated files',t=>{
  const f=fixture(t);f.seed(f.remote,'20261202','20261127');f.prepare('20261204','20261127');
  f.put(f.remote,'unrelated.json',{keep:true});const before=f.image();f.ok();
  assert.equal(f.image()[h('20261202')],before[h('20261202')]);
  assert.equal(f.image()['unrelated.json'],before['unrelated.json']);
  assert.equal(f.read(f.remote,latestH).summary.date,'20261204');
  assert.deepEqual(f.read(f.remote,'files.json').holdings,[h('20261202'),h('20261204')]);
});
test('historical replay never rolls back either latest date',t=>{
  const f=fixture(t);f.seed(f.remote,'20261204','20261204');f.prepare('20261203','20261127');f.ok();
  assert.equal(f.read(f.remote,latestH).summary.date,'20261204');
  assert.equal(f.read(f.remote,latestI).summary.date,'20261204');
  assert.ok(fs.existsSync(f.file(f.remote,h('20261203'))));
});
test('same-date conflicting snapshot rejected without changing files',t=>{
  const f=fixture(t);f.seed(f.remote,'20261204','20261127',1);f.prepare('20261204','20261127',9);
  const before=f.image(),r=f.merge();assert.notEqual(r.status,0);assert.match(r.stderr,/Conflicting existing snapshot/);assert.deepEqual(f.image(),before);
});
test('replay is byte-for-byte idempotent',t=>{
  const f=fixture(t);f.seed(f.remote,'20261202','20261127');f.prepare('20261204','20261127');f.ok();
  const before=f.image();f.ok();assert.deepEqual(f.image(),before);
});
test('new remote history arriving after staging survives replay and index rebuild',t=>{
  const f=fixture(t);f.seed(f.remote,'20261202','20261127');f.prepare('20261204','20261127');
  f.put(f.remote,h('20261203'),{summary:{date:'20261203'},fields:[],rawData:[]});
  f.ok();assert.deepEqual(f.read(f.remote,'files.json').holdings,[h('20261202'),h('20261203'),h('20261204')]);
});
test('holdings advances independently of older industry',t=>{
  const f=fixture(t);f.seed(f.remote,'20261203','20261203');f.prepare('20261204','20261127');f.ok();
  assert.equal(f.read(f.remote,latestH).summary.date,'20261204');
  assert.equal(f.read(f.remote,latestI).summary.date,'20261203');
});
test('invalid target and future industry rejected at staging',t=>{
  const f=fixture(t);f.seed(f.runner,'20261203','20261204');
  const r=spawnSync(process.execPath,['-',f.stage],{cwd:f.runner,input:blocks[0],encoding:'utf8',env:{...process.env,TARGET:'20261203'}});
  assert.notEqual(r.status,0);assert.match(r.stderr,/Invalid snapshot dates/);
});
test('workflow retry retains fresh remote and never replaces archive directory',()=>{
  assert.match(workflow,/for i in 1 2 3; do\s+git fetch origin main\s+git reset --hard origin\/main/);
  assert.doesNotMatch(workflow,/rm -rf data_pocket/);
  assert.match(workflow,/git push origin HEAD:main/);
});

test('only successful durable data push marks archive changed',()=>{
  assert.match(workflow,/outputs:\s+archive_changed: \$\{\{ steps\.commit_archive\.outputs\.changed \}\}/);
  assert.match(workflow,/if git diff --staged --quiet; then\s+echo "Validated data already present"\s+echo "changed=false" >> "\$GITHUB_OUTPUT"\s+exit 0/);
  assert.match(workflow,/if git push origin HEAD:main; then\s+echo "changed=true" >> "\$GITHUB_OUTPUT"\s+exit 0/);
  assert.equal((workflow.match(/echo "changed=true"/g)||[]).length,1);
});
test('Pages handoff requires success and changed archive or confirmed publication mismatch',()=>{
  const job=workflow.slice(workflow.indexOf('  deploy_pocket_pages:'));
  assert.match(job,/needs: crawl-pocket-00981a/);
  assert.match(job,/needs\.crawl-pocket-00981a\.result == 'success' && \(needs\.crawl-pocket-00981a\.outputs\.archive_changed == 'true' \|\| needs\.crawl-pocket-00981a\.outputs\.publication_status == 'REPAIR'\)/);
  assert.match(job,/uses: \.\/\.github\/workflows\/deploy-pages\.yml/);
  assert.match(job,/pocket_expected_date: \$\{\{ needs\.crawl-pocket-00981a\.outputs\.target_date \}\}/);
  assert.doesNotMatch(job,/\n\s+target_date:/);
});
test('only downstream publication receives Pages permissions',()=>{
  const job=workflow.slice(workflow.indexOf('  deploy_pocket_pages:'));
  assert.match(job,/permissions:\s+contents: read\s+pages: write\s+id-token: write/);
  assert.doesNotMatch(workflow.slice(0,workflow.indexOf('  deploy_pocket_pages:')),/pages: write|id-token: write/);
});

test('publication check runs only for existing matching target without crawling',()=>{
  const step=workflow.slice(workflow.indexOf('      - name: Check publication for existing target'),workflow.indexOf('      # schedule-timing-summary:v2'));
  assert.match(step,/expected != '' && steps\.check_holdings\.outputs\.holdings_date == steps\.check_holdings\.outputs\.expected && steps\.check_holdings\.outputs\.should_run == 'false'/);
  assert.match(step,/node scripts\/check_pocket_00981a_publication\.js "\$TARGET"/);
  assert.match(workflow,/publication_status: \$\{\{ steps\.check_publication\.outputs\.status \}\}/);
});
