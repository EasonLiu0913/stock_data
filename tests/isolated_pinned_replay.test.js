'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {execFileSync}=require('node:child_process');
const {safePath,materialize,runIsolated}=require('../scripts/isolated_pinned_replay');
test('reject unsafe paths and unpinned images',()=>{
 for(const p of ['../x','/etc/passwd','a/../b','.git/config','a\\b',''])assert.equal(safePath(p),false);
 assert.throws(()=>runIsolated({image:'node:24',entry:'a.js',files:['a.js']}),/Digest-pinned/);
});
test('materializes only exact regular committed bytes',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'isolated-test-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const repo=path.join(root,'repo');fs.mkdirSync(repo);
 const git=a=>execFileSync('git',a,{cwd:repo,stdio:['ignore','pipe','pipe'],encoding:'utf8'}).trim();
 git(['init']);git(['config','user.name','test']);git(['config','user.email','test@example.com']);
 fs.writeFileSync(path.join(repo,'a.js'),'original');fs.symlinkSync('/etc/passwd',path.join(repo,'link'));
 git(['add','.']);git(['commit','-m','fixture']);const commit=git(['rev-parse','HEAD']);
 fs.writeFileSync(path.join(repo,'a.js'),'changed');
 const dest=path.join(root,'snapshot');
 const result=materialize({repo,commit,files:['a.js'],destination:dest});
 assert.equal(fs.readFileSync(path.join(dest,'a.js'),'utf8'),'original');
 assert.equal(result.files.length,1);
 assert.throws(()=>materialize({repo,commit,files:['link'],destination:path.join(root,'bad')}),/nonregular/);
 assert.throws(()=>materialize({repo,commit,files:['missing'],destination:path.join(root,'bad')}),/Missing/);
});
