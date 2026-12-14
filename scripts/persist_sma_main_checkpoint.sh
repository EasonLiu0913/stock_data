#!/usr/bin/env bash
set -euo pipefail
date="$1"
[[ "$date" =~ ^20[0-9]{6}$ ]]
git config --global --add safe.directory "$GITHUB_WORKSPACE"
cd "$GITHUB_WORKSPACE"
git config user.name 'github-actions[bot]'
git config user.email 'github-actions[bot]@users.noreply.github.com'
file="data_fubon/fubon_${date}_sma.json"
failed="data_fubon/fubon_${date}_sma_failedList.json"
git add -A -- "$file" "$failed" 2>/dev/null || {
  for p in "$file" "$failed"; do
    if [[ -e "$p" ]] || git ls-files --error-unmatch "$p" >/dev/null 2>&1; then git add -A -- "$p"; fi
  done
}
if git diff --cached --quiet; then exit 0; fi
while IFS= read -r p; do
  [[ "$p" == "$file" || "$p" == "$failed" ]] || { echo "Unexpected staged path: $p" >&2; exit 1; }
done < <(git diff --cached --name-only)
git commit -m "data: checkpoint SMA ${date}"
# Do not overwrite concurrent changes to the same target file.
for attempt in 1 2 3 4 5; do
  if git pull --rebase origin main && git push origin HEAD:main; then exit 0; fi
  git rebase --abort 2>/dev/null || true
  sleep 5
done
echo "SMA checkpoint push failed" >&2
exit 1
