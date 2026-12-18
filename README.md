# books-reader

`books-reader` 是阅读器、宿主契约、DeepSeek Harness（DSH）插件与移动端 App 的统一仓库（npm workspaces monorepo）。书稿内容继续留在独立的 `books-zh` 内容仓库，本仓库通过外部内容目录（`data/library.json`、书稿、`links/`）实时读取，不打包书稿快照。

**0.2.0 起仓库完成合并**：原 `books-zh/reader` 与 `dsh-books-reader` 两个旧仓库的代码全部迁入这里；`books-zh` 只保留书籍内容，旧 `dsh-books-reader` 已归档删除。

## 目录结构

```text
books-reader/
├── package.json                      workspaces: ["packages/*"]，统一版本 0.2.0
├── packages/
│   ├── host-contract/                @wenxpro/books-reader-host-contract
│   │   └── index.js                  契约 books-reader-host/1：路由、内容清单/白名单、嵌入协议、校验函数
│   ├── reader-core/                  @wenxpro/books-reader-core
│   │   ├── index.html / app.js / style.css / theme-ios.css / lib/ / vendor/
│   │   ├── host/                     DSH 嵌入模式：dsh-base.css、dsh-final.css、dsh-embed.js
│   │   ├── host-manifest.json        宿主模式声明（契约、入口、样式顺序、协议）
│   │   ├── server.mjs                本地预览 / 局域网静态服务（--content <内容目录>）
│   │   ├── tools/build-data.mjs      从外置内容目录生成 data/library.json 与 relations.json
│   │   └── test/                     路由/状态/Markdown/TTS/主题宿主/协议/夹具/完整书稿一致性测试
│   ├── host-dsh-server/              @wenxpro/dsh-books-reader（DSH 服务端插件，包名沿用）
│   │   ├── src/index.js              /books-reader 路由、白名单、状态 API、/books 命令
│   │   └── cordis.patch.yml          bundle patch（服务端 + 客户端两行）
│   └── host-dsh-client/              @wenxpro/dsh-books-reader-client（DSH 客户端插件）
│       └── lib/client.js             侧栏入口、iframe 视口、目录选择/配置页、postMessage 刷新
├── apps/
│   └── mobile/                       原生 App（Capacitor 7，iOS/Android，原生后台 TTS；原 books-zh/app）
├── fixtures/hongloumeng-mini/        验证夹具：红楼梦·卷首 + 一小段红楼梦导读 + 2 条关联
├── docs/
│   ├── host-contract.md              契约、路由/白名单、状态 API、嵌入协议
│   └── host-seams.md                 DSH 宿主接缝登记（0.1.x 实测记录 + 0.2.0 说明）
├── scripts/                          sync-core、validate、precommit、smoke、e2e-host、release 校验
└── .github/workflows/{verify,release}.yml
```

配套内容仓库 `../books-zh`（只保留书稿）：

```text
books-zh/
├── 红楼梦/ 红楼梦导读/ 金瓶梅/ 金瓶梅导读/ 水浒传/ 水浒传导读/
├── links/                   跨书关联源数据（jsonl）
└── data/library.json、data/relations.json   由本仓库 build-data 生成
```

## 主要设计

| 方面 | 做法 |
|---|---|
| 单一阅读器内核 | `packages/reader-core` 是唯一源码：独立 Web/PWA、DSH 嵌入、原生 App 打包都使用它 |
| 单一 iOS 主题源 | `reader-core/theme-ios.css`（`html[data-ios-theme]`）；`index.html` 按 `style.css → host/dsh-base.css → theme-ios.css → host/dsh-final.css` 直接加载，无复制/拼装 |
| 宿主嵌入模式 | 全部在 `reader-core/host/*`，选择器以 `html[data-dsh-embed]` 限定；`host/dsh-embed.js` 在 `<head>` 同步执行，复制宿主 `--dsw-*` 令牌并跟随明暗切换 |
| 内容与阅读器分离 | 外部目录只需内容：`data/library.json`（兼容旧布局 `reader/data/library.json`）、`data/relations.json`、书稿与书页说明链接 |
| 白名单与路径安全 | 服务端按清单构建白名单（章节/译文/书页链接/清单关联），`realpath` 防符号链接逃逸；根 README、`book.json`、`links/` 源数据、`.git` 等返回 404 |
| 宿主契约 | `packages/host-contract` 单一契约；`/books-reader/__dsh/status`、`/books --json`、`library.json` 校验、`books-reader-host/1` postMessage 协议 |
| 刷新 | 客户端发 `{source:'books-reader-host', type:'refresh'}`；reader-core 宿主桥 `location.reload()` 保留 hash，加载完成回发 `ready` |
| 统一版本/发布 | 四个包同版本；`scripts/sync-core.mjs` 在 pretest/prepack/CI 生成 server 内置运行时；单 tag 产出四个 tarball |

## 本地预览（独立 Web / 手机）

```sh
# 在 books-reader 仓库根目录
node packages/reader-core/server.mjs --content ../books-zh
# 或 npm run preview（等价的 --content ../books-zh）
```

终端打印本机与局域网地址；`/reader/` 由 `reader-core` 提供，内容来自 `--content` 目录。`BOOKS_DIR` / `--content` 可指定任意内容目录（夹具、其他内容仓库或旧 books-zh 布局）。

## 构建内容清单与校验完整书稿

```sh
node packages/reader-core/tools/build-data.mjs --root ../books-zh
BOOKS_DIR=../books-zh node --test packages/reader-core/test/content.test.mjs
```

`build-data` 扫描内容目录中每个带 `book.json` 的书目录，校验章节 H1/编号、白话逐段对应、`links/` 关联锚点，输出 `data/library.json` 与 `data/relations.json`。完整书稿测试文件 `packages/reader-core/test/content.test.mjs` 在未找到 `BOOKS_DIR`/`../books-zh` 时自动跳过（CI 用夹具覆盖核心逻辑）。

## 验证夹具（红楼序章 + 一小段解读）

`fixtures/hongloumeng-mini/` 只收：

- `红楼梦/脂评汇本/001-卷首.md` —— 戚蓼生序 + 甲戌本凡例（源自 `books-zh/红楼梦/脂评汇本/000-卷首.md`；文件名编号 `001-` 走路由，H1 仍是「卷首」）；
- `红楼梦导读/正文/001-第一回精读一.md` —— 只保留原文开头两段；
- `links/hongloumeng-mini.jsonl` —— 2 条从卷首指向导读节选第 1 段的关联。

重新生成夹具清单：`node packages/reader-core/tools/build-data.mjs --root fixtures/hongloumeng-mini`。

## 测试与 CI

```sh
npm ci --no-audit --no-fund
sh scripts/precommit.sh          # 加 --clean 强制重装依赖
```

`precommit.sh` 步骤（与 `.github/workflows/verify.yml` 一致）：

1. `sync-core.mjs` + `--check`、`validate-packages.mjs`、`check-release-version.mjs`（统一版本/契约/移动端/发布卫生）；
2. `host-contract` 测试（6 项）；
3. `reader-core` 测试（路由、状态、Markdown、TTS、主题宿主、host-bridge、夹具、移动端构建脚本、本地预览服务共 42 项；若存在 `../books-zh` 额外运行完整书稿一致性测试 22 项）；
4. `host-dsh-server` 测试（14 项）；
5. `host-dsh-client` 测试（17 项）；
6. `scripts/smoke-clean-install.mjs`（`npm pack` 服务端 + 客户端 → 解包运行，校验内置 reader-core/契约、白名单、ETag 304、命令）；
7. 再次 `sync-core --check`。

## 移动端 App（`apps/mobile`）

原 `books-zh/app` 已迁入。`scripts/build-web.mjs` 从本仓库 `packages/reader-core` 取阅读器运行时、从外置内容目录取书稿，生成 `apps/mobile/www/`（构建产物不入库）：

```sh
cd apps/mobile
npm install
npm run build:web        # 默认内容目录：monorepo 同级 ../books-zh；也可 BOOKS_DIR=... 或 --content
npm run sync             # = build:web + cap sync
npm run build:android    # JDK 21 + Android SDK + Gradle 前置检查后构建 debug APK
npx cap open ios         # 或 npx cap open android
```

本机/设备相关的路径（JDK 21 安装位置、Gradle 缓存、iPad UDID、adb 重启等）不写进项目：记录在工作区 `.notes/android-build/` 与 `.notes/ios-device/`；项目 README 只保留换机器仍成立的前置条件与命令。

原生 App 说明见 [apps/mobile/README.md](apps/mobile/README.md)。

## DSH 插件打包与安装

```sh
mkdir -p dist
(cd packages/host-contract && npm pack --pack-destination ../../dist --silent)
(cd packages/reader-core && npm pack --pack-destination ../../dist --silent)
(cd packages/host-dsh-server && npm pack --pack-destination ../../dist --silent)
(cd packages/host-dsh-client && npm pack --pack-destination ../../dist --silent)
```

DSH 只需安装服务端 + 客户端两个 tarball（服务端 `prepack` 自动执行 `sync-core`，内置 reader-core 与契约）。在仓库根目录打包后：

```sh
cd ~/.dsh/profiles/desktop
npm install --no-audit --no-fund \
  <repo>/dist/wenxpro-dsh-books-reader-0.2.0.tgz \
  <repo>/dist/wenxpro-dsh-books-reader-client-0.2.0.tgz
```

把 `<repo>` 替换为本仓库的本地路径（或 npm 发布后的版本号）。

包名保持 `@wenxpro/dsh-books-reader` / `@wenxpro/dsh-books-reader-client`，profile `dsh.profile.bundles` 无需改动。`booksDir` 在 profile `cordis.patch.yml` 或「书房」面板/「插件 → 书房」中设置，指向 `books-zh` 内容目录即可（`data/library.json` 或旧 `reader/data/library.json` 均可）。

## 真实宿主回归

前置：Desktop DSH 以 `cdp` 端口启动、profile 已安装 0.2.0 包，且 `books-reader.booksDir` 指向夹具 `fixtures/hongloumeng-mini`。

```sh
open -na "DeepSeek Harness" --args --remote-debugging-port=9333
node scripts/e2e-host.mjs
```

脚本验证主题桥/样式顺序、2 本书书架、卷首正文与 2 处跨书关联、解读气泡、导读节选、设置抽屉、PWA 隐藏、宿主 Light/Dark 切换与 `books-reader-host/1` postMessage 刷新，并在结束时恢复宿主主题与阅读器状态。

## 发布

- 提升版本：同步修改根 `package.json`、四个 `packages/*/package.json`（以及 `reader-core/host-manifest.json` 的 `version`、`reader-core/package.json` 对契约包的依赖版本）；`check-release-version.mjs vX.Y.Z` 会校验。
- 推送 tag `vX.Y.Z` 触发 `.github/workflows/release.yml`：完整校验 → tag 校验 → 打包四个 tarball → GitHub Release；配置 `NPM_TOKEN` 时发布四个包到 npm。
- push/PR 触发 `.github/workflows/verify.yml`：与 `precommit.sh` 等价的只读校验。

## 仓库历史

0.2.0 起，原 `books-zh/reader`（独立 Web/PWA 阅读器）与 `dsh-books-reader`（DSH 服务端/客户端插件）合并为 `books-reader` monorepo：阅读器内核、宿主契约、DSH 插件与移动端 App 在这里统一版本与发布；书稿内容继续放在独立的 `books-zh` 内容仓库，按外部内容目录实时读取。

本机环境、设备与迁移备份等特定信息记录在工作区 `.notes/`，不随仓库分发。
