'use strict';
// Dedicated per-date Git refs store *working* snapshots, never official/main output.
// GitHub Actions supplies its own checkout credential; no new token is read or printed.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {spawnSync} = require('node:child_process');
const ROOT = path.resolve(__dirname, '../..');
const STATE = '.cathay-checkpoint-state.json';
const DATA = 'checkpoint.json';
const UNIVERSE = 'universe.json';
const enabled = () => process.env.CATHAY_DURABLE_CHECKPOINT === 'true';
const dateRef = iso => {
    if (!/^20\d{2}-\d{2}-\d{2}$/.test(iso)) throw Error('Invalid checkpoint date');
    return 'refs/heads/cathay-checkpoint/' + iso.replaceAll('-', '');
};
function error(message) {
    const e = new Error('Cathay checkpoint: ' + message);
    e.checkpointFailed = true;
    return e;
}
function git(root, args, input, allowFailure = false) {
    const r = spawnSync('git', args, {cwd:root, input, encoding:'utf8',
        maxBuffer:64*1024*1024, timeout:120000, env:{...process.env,
            GIT_AUTHOR_NAME:'github-actions[bot]',GIT_AUTHOR_EMAIL:'41898282+github-actions[bot]@users.noreply.github.com',
            GIT_COMMITTER_NAME:'github-actions[bot]',GIT_COMMITTER_EMAIL:'41898282+github-actions[bot]@users.noreply.github.com'}});
    if (r.status !== 0 && !allowFailure) throw error(args[0] + ' failed (' + (r.status ?? 'timeout') + ')');
    return r;
}
function remoteHead(root, ref) {
    const r = git(root,['ls-remote','--exit-code','--heads','origin',ref],undefined,true);
    if (r.status === 2) return null;
    if (r.status !== 0) throw error('cannot determine remote checkpoint ref');
    const rows = r.stdout.trim().split('\n');
    const [sha, name] = rows[0].split(/\s+/);
    if (rows.length !== 1 || name !== ref || !/^[a-f0-9]{40}$/.test(sha)) throw error('invalid remote head');
    return sha;
}
function writeAtomic(file, data) {
    fs.mkdirSync(path.dirname(file),{recursive:true});
    const tmp = file + '.tmp-' + process.pid;
    fs.writeFileSync(tmp,data);
    fs.renameSync(tmp,file);
}
function verifyUniverse(snapshot, isoDate, payload) {
    if (!snapshot || snapshot.date!==isoDate || !Array.isArray(snapshot.stocks) || !snapshot.stocks.length ||
        !Array.isArray(snapshot.sourceFiles) || snapshot.stocks.some(r=>!r ||
            !/^[A-Z0-9]{4,12}$/.test(r.code) || typeof r.name!=='string' || typeof r.category!=='string') ||
        new Set(snapshot.stocks.map(r=>r.code)).size!==snapshot.stocks.length)
        throw error('invalid frozen stock universe');
    const hash=crypto.createHash('sha256').update(snapshot.stocks.map(r=>[r.code,r.name,r.category].join('|')).join('\n')).digest('hex');
    if (snapshot.universeHash!==hash || (payload &&
        (payload.stockUniverse.hash!==hash || payload.stockUniverse.expectedStockCount!==snapshot.stocks.length)))
        throw error('frozen stock universe hash/count mismatch');
    return snapshot;
}
function readUniverse(workDir, isoDate) {
    if (!enabled()) return null;
    const file=path.join(workDir,UNIVERSE);
    if (!fs.existsSync(file)) return null;
    return verifyUniverse(JSON.parse(fs.readFileSync(file,'utf8')),isoDate);
}
function restore({isoDate, workDir, filePath, force=false, root=ROOT}) {
    if (!enabled()) return null;
    const ref = dateRef(isoDate), parent = remoteHead(root,ref);
    if (parent) {
        git(root,['fetch','--no-tags','origin',ref]);
        if (git(root,['rev-parse','FETCH_HEAD']).stdout.trim() !== parent) throw error('checkpoint ref moved during restore');
        const raw=git(root,['show',parent+':'+DATA]).stdout;
        const p=JSON.parse(raw);
        if (p.date !== isoDate || !p.stockUniverse?.hash || !p.stocks ||
            !Array.isArray(p.unavailableStocks) || !Array.isArray(p.failedStocks)) throw error('checkpoint identity invalid');
        const universeRaw=git(root,['show',parent+':'+UNIVERSE]).stdout;
        verifyUniverse(JSON.parse(universeRaw),isoDate,p);
        writeAtomic(path.join(workDir,UNIVERSE),universeRaw);
        if (!force) {
            writeAtomic(filePath,raw);
            console.log('Cathay checkpoint restored ' + parent + ': '+Object.keys(p.stocks).length+' successful; '+p.unavailableStocks.length+' no-trade; '+p.failedStocks.length+' failed');
        }
    }
    writeAtomic(path.join(workDir,STATE),JSON.stringify({isoDate,ref,parent}));
    return parent;
}
function save(filePath, payload, universe, root=ROOT) {
    if (!enabled()) return null;
    const statePath=path.join(path.dirname(filePath),STATE);
    if (!fs.existsSync(statePath)) throw error('restore must initialize checkpoint state');
    const state=JSON.parse(fs.readFileSync(statePath,'utf8'));
    if (state.isoDate!==payload.date || state.ref!==dateRef(payload.date) ||
        (state.parent!==null && !/^[a-f0-9]{40}$/.test(state.parent))) throw error('state identity mismatch');
    // Serialize the validated snapshot from this runner; no checkout, reset or main edits.
    const raw=fs.readFileSync(filePath);
    const blob=git(root,['hash-object','-w','--stdin'],raw).stdout.trim();
    const snapshot=verifyUniverse({...universe,date:payload.date},payload.date,payload);
    const universeRaw=JSON.stringify(snapshot)+'\n';
    const universeBlob=git(root,['hash-object','-w','--stdin'],universeRaw).stdout.trim();
    writeAtomic(path.join(path.dirname(filePath),UNIVERSE),universeRaw);
    const tree=git(root,['mktree'],'100644 blob '+blob+'\t'+DATA+'\n100644 blob '+universeBlob+'\t'+UNIVERSE+'\n').stdout.trim();
    // Avoid duplicate commits on a no-change final checkpoint.
    if (state.parent && git(root,['rev-parse',state.parent+'^{tree}']).stdout.trim()===tree) return state.parent;
    const args=['commit-tree',tree];
    if (state.parent) args.push('-p',state.parent);
    args.push('-m','Cathay checkpoint '+payload.date+' ('+Object.keys(payload.stocks).length+' successful)');
    const sha=git(root,args).stdout.trim();
    // Fast-forward only: a competing writer may have saved newer progress.
    // A failed/ambiguous push is resolved by checking the actual remote ref; never force.
    git(root,['push','origin',sha+':'+state.ref],undefined,true);
    if (remoteHead(root,state.ref)!==sha) throw error('checkpoint push not verified; stop collection rather than overwrite or lose progress');
    writeAtomic(statePath,JSON.stringify({...state,parent:sha}));
    console.log('Cathay checkpoint saved '+sha+' '+payload.date+': '+Object.keys(payload.stocks).length+' successful; '+payload.unavailableStocks.length+' no-trade; '+payload.failedStocks.length+' failed');
    return sha;
}
module.exports={enabled,restore,save,dateRef,readUniverse,verifyUniverse};
