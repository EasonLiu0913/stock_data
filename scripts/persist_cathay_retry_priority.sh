#!/usr/bin/env bash
set -euo pipefail
# Only invoked on the isolated GitHub Actions checkout, never a user's working tree.
[[ "${GITHUB_ACTIONS:-}" == true && -n "${RUNNER_TEMP:-}" ]]
src="$RUNNER_TEMP/cathay-retry-observations"
dest="data_fubon_broker_details/.retry-priority"
shopt -s nullglob
files=("$src"/*.json)
if (( ${#files[@]} == 0 )); then echo 'Cathay retry priority: no observations to publish'; exit 0; fi
node - "$src" <<'NODE'
const fs=require('fs'),path=require('path');
const {validateReceipt}=require('./scripts/lib/cathay_retry_priority');
const dir=process.argv[2];
for(const name of fs.readdirSync(dir).filter(n=>n.endsWith('.json'))) {
  const r=validateReceipt(JSON.parse(fs.readFileSync(path.join(dir,name),'utf8')),name);
  if(r.run_id!==process.env.GITHUB_RUN_ID || r.run_attempt!==(process.env.GITHUB_RUN_ATTEMPT||'1')) throw Error('wrong run receipt');
}
NODE
git config user.name 'github-actions[bot]'
git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
for attempt in 1 2 3 4 5; do
  git fetch origin main
  git reset --hard origin/main
  mkdir -p "$dest"
  for f in "${files[@]}"; do
    name="$(basename "$f")"
    cp "$f" "$dest/$name"
    git add -- "$dest/$name"
  done
  if git diff --cached --quiet; then exit 0; fi
  git commit -m "Save Cathay retry priority observations ${GITHUB_RUN_ID}"
  if git push origin HEAD:main; then
    echo "Cathay retry priority receipts persisted: ${#files[@]}"
    exit 0
  fi
  sleep 5
done
exit 1
