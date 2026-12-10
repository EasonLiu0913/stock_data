'use strict';
// Fingerprint the final publication payload, not the repository commit.
// No deployment decision or repository write is performed here.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function fingerprintSite(root) {
  const hash = crypto.createHash('sha256');
  hash.update('pages-content-v1\0');
  const buffer = Buffer.alloc(1024 * 1024);
  let files = 0;
  let bytes = 0;
  function visit(relative) {
    const directory = path.join(root, relative);
    const entries = fs.readdirSync(directory, { withFileTypes: true })
      .sort((a,b) => Buffer.compare(Buffer.from(a.name), Buffer.from(b.name)));
    for (const entry of entries) {
      const rel = relative ? relative + '/' + entry.name : entry.name;
      const file = path.join(root, rel);
      if (entry.isDirectory()) { visit(rel); continue; }
      if (!entry.isFile()) throw new Error('Unsupported publication entry: ' + rel);
      const stat = fs.statSync(file);
      const fileHash = crypto.createHash('sha256');
      const fd = fs.openSync(file, 'r');
      let count = 0;
      try {
        for (;;) {
          const n = fs.readSync(fd, buffer, 0, buffer.length, null);
          if (!n) break;
          fileHash.update(buffer.subarray(0, n));
          count += n;
        }
      } finally { fs.closeSync(fd); }
      const after = fs.statSync(file);
      if (count !== stat.size || after.size !== stat.size || after.mtimeMs !== stat.mtimeMs)
        throw new Error('Publication file changed during fingerprint: ' + rel);
      hash.update(JSON.stringify([rel, count, fileHash.digest('hex')]) + '\n');
      files++;
      bytes += count;
    }
  }
  if (!fs.lstatSync(root).isDirectory()) throw new Error('Publication root must be a directory');
  visit('');
  if (!files) throw new Error('Empty publication tree');
  return {schema_version: 1, sha256: hash.digest('hex'), files, bytes};
}
if (require.main === module) {
  try {
    if (process.argv.length !== 3) throw new Error('Usage: node scripts/pages_content_fingerprint.js <site>');
    console.log(JSON.stringify(fingerprintSite(process.argv[2])));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { fingerprintSite };
