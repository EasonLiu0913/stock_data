'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fingerprintSite } = require('../scripts/pages_content_fingerprint');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pages-fingerprint-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}
test('identical contents and paths produce identical fingerprints regardless of creation order and timestamps', t => {
  const a = fixture(t), b = fixture(t);
  for (const [root, names] of [[a,['a','b']], [b,['b','a']]]) {
    for (const name of names) fs.writeFileSync(path.join(root,name),name);
  }
  fs.utimesSync(path.join(b,'a'),new Date(0),new Date(0));
  assert.deepEqual(fingerprintSite(a),fingerprintSite(b));
  assert.equal(fingerprintSite(a).files,2);
  assert.equal(fingerprintSite(a).bytes,2);
});
test('same-size content changes alter fingerprint', t => {
  const root=fixture(t), file=path.join(root,'index.html');
  fs.writeFileSync(file,'abc');
  const before=fingerprintSite(root);
  fs.writeFileSync(file,'xyz');
  assert.notEqual(fingerprintSite(root).sha256,before.sha256);
});
test('renaming, adding and removing files changes fingerprint', t => {
  const root=fixture(t);
  fs.writeFileSync(path.join(root,'a'),'x');
  const before=fingerprintSite(root);
  fs.renameSync(path.join(root,'a'),path.join(root,'b'));
  const renamed=fingerprintSite(root);
  assert.notEqual(renamed.sha256,before.sha256);
  fs.mkdirSync(path.join(root,'nested'));
  fs.writeFileSync(path.join(root,'nested','a'),'y');
  assert.notEqual(fingerprintSite(root).sha256,renamed.sha256);
  fs.unlinkSync(path.join(root,'nested','a'));
  assert.deepEqual(fingerprintSite(root),renamed);
});
test('binary files larger than read buffer are fingerprinted completely',t=>{
  const root=fixture(t), file=path.join(root,'data.bin');
  const data=Buffer.alloc(2*1024*1024+17,123);
  fs.writeFileSync(file,data);
  const before=fingerprintSite(root);
  assert.equal(before.bytes,data.length);
  data[data.length-1]=124;
  fs.writeFileSync(file,data);
  assert.notEqual(fingerprintSite(root).sha256,before.sha256);
});
test('empty publication tree is rejected',t=>{
  assert.throws(()=>fingerprintSite(fixture(t)),/Empty publication tree/);
});
test('symbolic link is rejected',t=>{
  const root=fixture(t);
  fs.writeFileSync(path.join(root,'index.html'),'ok');
  fs.symlinkSync('index.html',path.join(root,'alias'));
  assert.throws(()=>fingerprintSite(root),/Unsupported publication entry/);
});
