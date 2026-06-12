#!/usr/bin/env bash
# Fetch the pinned DeepBook Predict sources used by codegen (vendor/ is git-ignored).
# Re-run after a testnet redeploy announcement, then: pnpm --filter @updown/chain codegen
set -euo pipefail
cd "$(dirname "$0")/.."
BRANCH="${1:-predict-testnet-4-16}"
rm -rf vendor/deepbookv3
git clone --depth 1 -b "$BRANCH" https://github.com/MystenLabs/deepbookv3 vendor/deepbookv3
echo "vendored deepbookv3@$BRANCH"
