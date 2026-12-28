#!/usr/bin/env bash
set -euo pipefail

die() {
  printf '%s\n' "$*" >&2
  exit 1
}

usage='Usage: npm run release -- [--stable] [patch|minor|major|current]
The default is a patch pre-release. Use --stable for the stable channel.
Use current to publish the existing version.'
pre_release=true
channel=pre-release
retry='npm run release -- current'
if [[ ${1:-} == --stable ]]; then
  pre_release=false
  channel=stable
  retry='npm run release -- --stable current'
  shift
fi
if [[ ${1:-} == --help ]]; then
  printf '%s\n' "$usage"
  exit 0
fi
[[ $# -le 1 ]] || die "$usage"
bump=${1:-patch}
case "$bump" in
  patch|minor|major|current) ;;
  *) die "$usage" ;;
esac

cd -- "$(dirname -- "$0")/.."
repository=ozyjay/Conatus
command -v gh >/dev/null || die 'Install the GitHub CLI (gh) to publish a release.'
[[ $(git branch --show-current) == main ]] || die 'Run the release from main.'
[[ -z $(git status --porcelain) ]] || die 'Commit or set aside your changes before releasing.'

for remote_url in "$(git remote get-url origin)" "$(git remote get-url --push --all origin)"; do
  case "${remote_url%.git}" in
    "https://github.com/$repository"|"git@github.com:$repository"|"ssh://git@github.com/$repository") ;;
    *) die "Set origin to github.com/$repository before releasing." ;;
  esac
done

gh auth status --hostname github.com
git fetch --no-tags origin main
git merge-base --is-ancestor FETCH_HEAD HEAD || die 'Bring your local main up to date with origin/main before releasing.'

if [[ $bump != current ]]; then
  npm version "$bump" --no-git-tag-version --ignore-scripts
  version=$(node -p 'require("./package.json").version')
  git commit --only -m "Release Conatus $version" -- package.json package-lock.json
else
  version=$(node -p 'require("./package.json").version')
fi
commit=$(git rev-parse HEAD)
if ! git -c push.followTags=false push origin "$commit:refs/heads/main"; then
  die "Push failed. Resolve the Git error, then retry with $retry."
fi
if ! gh workflow run publish.yml --repo "$repository" --ref main \
  -f "version=$version" -f "commit=$commit" -f "pre_release=$pre_release" -f publish=true; then
  die "Dispatch failed for $version. Check the Actions page, then use $retry if no run was created."
fi
printf 'Requested Marketplace publishing for %s on the %s channel. Follow it at https://github.com/%s/actions/workflows/publish.yml\n' "$version" "$channel" "$repository"
