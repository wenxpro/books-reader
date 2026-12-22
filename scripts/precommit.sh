#!/bin/sh
# books-reader monorepo 的提交前自检（与 CI verify.yml 步骤一致）。
#
#   sh scripts/precommit.sh           # 缺依赖时自动 npm ci，否则复用现有 node_modules
#   sh scripts/precommit.sh --clean   # 强制删除 node_modules 后重新 npm ci
set -eu

cd "$(dirname "$0")/.."

CLEAN=0
for arg in "$@"; do
  case "$arg" in
    --clean) CLEAN=1 ;;
    *) echo "未知参数：$arg" >&2; exit 2 ;;
  esac
done

step() { printf '\n=== %s ===\n' "$1"; }

if [ "$CLEAN" = "1" ] || [ ! -d "node_modules/@deepseek-ai/schemastery" ]; then
  step "0/7 安装 workspace 依赖（npm ci）"
  if [ "$CLEAN" = "1" ]; then
    rm -rf node_modules packages/*/node_modules
  fi
  if [ -f package-lock.json ]; then
    npm ci --no-audit --no-fund
  else
    npm install --no-audit --no-fund
  fi
fi

step "1/7 构建 reader-core（Vite + Vue 3 + Ionic）、同步契约运行时并校验四包、统一版本与移动端版本"
npm run --silent build:reader
node scripts/sync-core.mjs
node scripts/sync-core.mjs --check
node scripts/validate-packages.mjs
VERSION=$(node -p "require('./package.json').version")
node scripts/check-release-version.mjs "v$VERSION"
node --check packages/host-dsh-server/src/index.js
node --check packages/host-dsh-client/lib/client.js
node --check packages/reader-core/tools/build-data.mjs
node --check packages/reader-core/server.mjs
node --check packages/reader-core/app.js
node --check apps/mobile/scripts/build-web.mjs
node --check apps/mobile/scripts/android-build.mjs

step "2/7 host-contract 契约测试"
node --test packages/host-contract/test/*.test.mjs

step "3/7 reader-core 测试（路由/状态/TTS/主题宿主/夹具数据）"
node --test packages/reader-core/test/*.test.mjs

step "4/7 host-dsh-server 测试（目录校验/路由白名单/主题宿主/命令/缓存）"
node --test packages/host-dsh-server/test/*.test.js

step "5/7 host-dsh-client 测试（bundle 契约/槽位/目录选择/宿主协议）"
node --test packages/host-dsh-client/test/*.test.mjs

step "6/7 发布包烟测（npm pack + 解包运行）"
node scripts/smoke-clean-install.mjs

step "7/7 重新校验构建产物一致"
node scripts/sync-core.mjs --check

printf '\n全部通过。\n'
