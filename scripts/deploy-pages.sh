#!/usr/bin/env bash
# Build the site and publish web/dist to the gh-pages branch, which GitHub Pages serves at
# https://roboht.github.io/pinpoint/.
#
#   scripts/deploy-pages.sh             build, commit to gh-pages and push it to origin
#   scripts/deploy-pages.sh --no-push   build and commit to the local gh-pages branch only
#
# Environment: REMOTE (default origin), BRANCH (default gh-pages).
#
# The branch holds only the built files, a .nojekyll file (so Pages serves every file as it is) and a 404.html
# copy of index.html (so a mistyped path under /pinpoint/ still opens the site). It is prepared in a temporary
# git worktree, so the current branch and its working tree are never touched.
set -euo pipefail

REMOTE="${REMOTE:-origin}"
BRANCH="${BRANCH:-gh-pages}"
PUSH=1
for arg in "$@"; do
  case "$arg" in
    --no-push) PUSH=0 ;;
    -h | --help)
      sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "unknown option: $arg (try --help)" >&2
      exit 2
      ;;
  esac
done

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

echo "==> Regression gate (results/gate.json)"
PY=".venv/Scripts/python"
[ -x "$PY" ] || PY=".venv/bin/python"
[ -x "$PY" ] || PY="python"
if ! "$PY" scripts/gate.py; then
  echo "the regression gate failed; fix the regression or update results/gate.json on purpose" >&2
  exit 1
fi

if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "not a git repository: $ROOT" >&2
  exit 1
fi
if ! git rev-parse --verify --quiet HEAD >/dev/null; then
  echo "the repository has no commits yet; commit the source before deploying" >&2
  exit 1
fi
SOURCE="$(git rev-parse --short HEAD)"
if [ -n "$(git status --porcelain -- web)" ]; then
  echo "note: web/ has uncommitted changes; the site is built from the working tree, not from $SOURCE" >&2
  SOURCE="$SOURCE with local changes"
fi

echo "==> Building the site in web/"
(
  cd web
  if [ -d node_modules ]; then
    echo "node_modules present, skipping install (delete it for a clean install)"
  elif [ -f package-lock.json ]; then
    npm ci --no-audit --no-fund
  else
    npm install --no-audit --no-fund
  fi
  npm run build
)
if [ ! -f web/dist/index.html ]; then
  echo "the build did not produce web/dist/index.html" >&2
  exit 1
fi

WORKTREE="$(mktemp -d "${TMPDIR:-/tmp}/pinpoint-pages.XXXXXX")"
cleanup() {
  git worktree remove --force "$WORKTREE" >/dev/null 2>&1 || true
  rm -rf "$WORKTREE"
  git worktree prune >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "==> Preparing the $BRANCH branch in a temporary worktree"
if git ls-remote --exit-code --heads "$REMOTE" "$BRANCH" >/dev/null 2>&1; then
  # Continue the published history.
  git fetch --quiet "$REMOTE" "$BRANCH"
  git worktree add --quiet --force -B "$BRANCH" "$WORKTREE" "$REMOTE/$BRANCH"
elif git show-ref --verify --quiet "refs/heads/$BRANCH"; then
  git worktree add --quiet --force "$WORKTREE" "$BRANCH"
else
  # First deploy: an orphan branch that shares no history with the source.
  git worktree add --quiet --orphan -b "$BRANCH" "$WORKTREE"
fi

# Replace everything in the branch with the new build.
find "$WORKTREE" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
cp -R web/dist/. "$WORKTREE/"
touch "$WORKTREE/.nojekyll"
cp "$WORKTREE/index.html" "$WORKTREE/404.html"

git -C "$WORKTREE" add --all
if git -C "$WORKTREE" diff --cached --quiet; then
  echo "==> The built site is unchanged; nothing to commit"
else
  git -C "$WORKTREE" commit --quiet -m "Deploy the site from $SOURCE"
  echo "==> Committed $(git -C "$WORKTREE" rev-parse --short HEAD) to $BRANCH"
fi

if [ "$PUSH" -eq 1 ]; then
  echo "==> Pushing $BRANCH to $REMOTE"
  git -C "$WORKTREE" push "$REMOTE" "$BRANCH"
  echo "==> Done. GitHub Pages serves the branch at https://roboht.github.io/pinpoint/ once Pages is set to deploy from $BRANCH."
else
  echo "==> Not pushed (--no-push). Push later with: git push $REMOTE $BRANCH"
fi
