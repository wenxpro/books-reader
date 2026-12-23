# books-reader

`books-reader` 是阅读器、宿主契约、DeepSeek Harness（DSH）插件与移动端 App 的统一仓库（npm workspaces monorepo）。阅读器不内置书稿，而是读取一个**外部内容目录**（`data/library.json`、分回 Markdown、`links/`）实时展示；内容目录的格式规范见 [`docs/content-authoring.md`](docs/content-authoring.md)。

可选接入公共笔记：内容目录的 `data/public-notes/`（由 `build-data --notes <books-notes 仓库>` 从 [books-notes](https://github.com/wenxpro/books-notes) 的发布包复制）提供所有人的公共划线与书签。阅读器默认关闭，设置里可切「精选 / 全部」；正文以虚线公共层叠加（本地划线优先），点开可看署名 / 摘录 / 笔记并「抄入我的笔记」（保留出处行），「笔记与划线」面板的「广场」tab 按书 / 贡献者 / 颜色 / 关键词浏览全部投稿。

## 目录结构

```text
books-reader/
├── package.json                      workspaces: ["packages/*"]，版本由 validate-packages / release 校验统一
├── packages/
│   ├── host-contract/                @wenxpro/books-reader-host-contract
│   │   └── index.js                  契约 books-reader-host/1：路由、内容清单/白名单、嵌入协议、校验函数
│   ├── reader-core/                  @wenxpro/books-reader-core（Vite 8 + Vue 3 + Ionic 9 组件按需注册）
│   │   ├── src/                      Vue 视图 / 面板组件 / 响应式核心（main.js、App.vue、views/、components/、core/）
│   │   ├── app.js / vendor/ionic.css Vite 构建产物（固定文件名，随仓库提交；npm run build:reader）
│   │   ├── index.html / style.css / theme-ios.css / lib/ / vendor/
│   │   ├── host/                     DSH 嵌入模式：dsh-base.css、dsh-final.css、dsh-embed.js
│   │   ├── host-manifest.json        宿主模式声明（契约、入口、样式顺序、协议）
│   │   ├── server.mjs                本地预览 / 局域网静态服务（--content <内容目录>）
│   │   ├── tools/build-data.mjs      线上数据构建：library.json / relations / search-index（.gz）与可选公共笔记包
│   │   └── test/                     路由/状态/Markdown/TTS/主题宿主/协议/夹具/可选完整书稿测试
│   ├── host-dsh-server/              @wenxpro/dsh-books-reader（DSH 服务端插件）
│   │   ├── src/index.js              /books-reader 路由、白名单、状态 API、/books 命令
│   │   └── cordis.patch.yml          bundle patch（服务端 + 客户端两行）
│   └── host-dsh-client/              @wenxpro/dsh-books-reader-client（DSH 客户端插件）
│       └── lib/client.js             侧栏入口、iframe 视口、目录选择/配置页、postMessage 刷新
├── apps/
│   └── mobile/                       原生 App（Capacitor 7，iOS/Android，原生后台 TTS）
├── fixtures/hongloumeng-mini/        示例内容目录：红楼梦·卷首 + 一小段导读 + 2 条关联
├── docs/
│   ├── content-authoring.md          内容目录与书稿格式规范（book.json / 章节 / 白话 / links / search-index / 笔记备份）
│   ├── host-contract.md              契约、路由/白名单、状态 API、嵌入协议
│   ├── host-seams.md                 DSH 宿主接缝登记（0.1.x 实测记录 + 0.2.0 说明）
│   ├── reader-next.md                演进记录（划线交互、页面栈、Vite + Vue 3 + Ionic 迁移）
│   └── manual-regression.md          手动回归清单（DSH 嵌入、iPad / iPhone 真机）
├── e2e/                              Playwright WebKit 端到端回归（npm run e2e，需完整内容目录）
├── scripts/                          sync-core、validate、precommit、smoke、e2e-host、release 校验
└── .github/workflows/{verify,release}.yml
```

外部内容目录的典型结构（详见 `docs/content-authoring.md`）：

```text
<content-dir>/
├── <书目录>/
│   ├── book.json             书与版本元数据
│   ├── README.md / 进度.md / 笔记/
│   ├── <版本目录>/NNN-*.md   原文分回
│   └── <白话目录>/<版本目录>/ 白话译文（可选）
├── links/                    跨书关联源数据（jsonl/json）
└── data/library.json、data/relations.json   由 build-data 生成（勿手改）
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

## 阅读功能（reader-core）

- **全文搜索**：`build-data` 同时生成 `<内容目录>/data/search-index.json`；书架页头搜索按钮打开面板，按空格分隔多词 AND 检索全书段落，结果高亮命中词，点击跳到对应章节段落（`?p=`）。
- **笔记与划线**：原文/对照直接使用系统选区：iPad App 在系统选区菜单里增加「划线 / 写笔记」，Web / PWA / Android 使用底部选区工具条（5 色点直选 + 复制 / 写笔记；白话模式不可用）；5 色纸感高亮与按颜色分类命名（localStorage `books-zh:highlight-color-names`）；点已有高亮可换色（整组同步）、写笔记、复制、删除并撤销；阅读设置页「笔记与划线」（当前书，按颜色筛选 / 跨段合并 / 点卡片跳段），书架顶栏可查看全部书籍；跨段按段落拆条并用 `groupId` 整组关联。
- **备份与恢复 v2**：备份 JSON 在进度/书签之外包含 `annotations`（按 id 合并，同 id 取较新）；v1 旧备份仍可导入。
- **DSH 多内容目录切换**：书架视口右下角「内容目录」按钮打开切换面板，列出当前目录、最近使用的目录（最多 5 个）、支持原生目录选择与手动输入路径；切换后通过 DSH 配置写入并自动重载阅读器。

> 交互与构建演进记录见 [`docs/reader-next.md`](docs/reader-next.md)：划线交互、页面栈与 Vite + Vue 3 + Ionic 9 迁移均已实现（Ionic 组件按需注册，未引入 Vant 4）。

## 本地预览（独立 Web / 手机）

阅读器界面由 Vite 构建为固定文件 `packages/reader-core/app.js` 与 `vendor/ionic.css`（已随仓库提交）。修改 `packages/reader-core/src/` 后先重新构建：

```sh
npm run build:reader                      # 或 npm run dev:reader 监听重建
```

```sh
# 在仓库根目录；<content-dir> 为任意外部内容目录
node packages/reader-core/server.mjs --content <content-dir> --port 8787
# 用示例夹具预览：
node packages/reader-core/server.mjs --content fixtures/hongloumeng-mini
# 或 npm run preview（等价的夹具预览）
```

终端打印本机与局域网地址；`/reader/` 由 `reader-core` 提供，内容来自 `--content`（或环境变量 `BOOKS_DIR`）。支持 `data/library.json` 新布局与 `reader/data/library.json` 旧布局。

## 内容规范与构建

完整格式（`book.json` 字段、章节 H1/段落解析、白话逐段对应、`links/` 关联锚点、白名单与常见报错）见 **[docs/content-authoring.md](docs/content-authoring.md)**。

```sh
# 生成内容清单与关联
node packages/reader-core/tools/build-data.mjs --root <content-dir>

# 可选：对完整内容目录运行内容一致性测试（未设置 BOOKS_DIR 时自动跳过）
BOOKS_DIR=<content-dir> node --test packages/reader-core/test/content.test.mjs
```

`build-data` 扫描内容目录里每个带 `book.json` 的书目录，校验章节 H1/编号、白话逐段对应与 `links/` 关联锚点，输出 `data/library.json` 与 `data/relations.json`。

## 示例内容目录（fixtures/hongloumeng-mini）

最小内容示例，同时用于真实宿主/嵌入回归：

- `红楼梦/脂评汇本/001-卷首.md` —— 戚蓼生序 + 甲戌本凡例（公版原文；编号 `001-` 走路由，H1 仍是「卷首」）；
- `红楼梦导读/正文/001-第一回精读一.md` —— 第一回精读一开头两段（解读类书示例）；
- `links/hongloumeng-mini.jsonl` —— 2 条从卷首指向导读节选第 1 段的关联。

重新生成夹具清单：`node packages/reader-core/tools/build-data.mjs --root fixtures/hongloumeng-mini`。

## 测试与 CI

```sh
npm ci --no-audit --no-fund
sh scripts/precommit.sh          # 加 --clean 强制重装依赖
```

`precommit.sh` 步骤（与 `.github/workflows/verify.yml` 一致；CI 额外用 `git diff --exit-code` 校验构建产物已提交且与源码一致）：

1. `npm run build:reader`（Vite 8 构建 `app.js` 与 `vendor/ionic.css`）、`sync-core.mjs` + `--check`、`validate-packages.mjs`、`check-release-version.mjs`（统一版本/契约/移动端/发布卫生）；
2. `host-contract` 测试（6 项）；
3. `reader-core` 测试（路由、状态、Markdown、章节渲染、TTS、主题宿主、host-bridge、夹具、移动端构建脚本、本地预览服务；设置 `BOOKS_DIR` 时额外运行完整书稿一致性测试）；
4. `host-dsh-server` 测试（14 项）；
5. `host-dsh-client` 测试（19 项）；
6. `scripts/smoke-clean-install.mjs`（`npm pack` 服务端 + 客户端 → 解包运行，校验内置 reader-core/契约、白名单、ETag 304、命令）；
7. 再次 `sync-core --check`。

### 端到端回归（Playwright WebKit，可选）

浏览器端回归脚本收录在 `e2e/`，覆盖选区工具条与 5 色划线、笔记与划线列表、全局列表与分类命名、页面栈与系统返回、设置 / 书签 / 搜索 / 备份 / 390 移动布局、假 SpeechSynthesis 与原生 TTS 桩、多关联气泡、公共笔记（虚线层 / 广场 / 抄入），共 8 个脚本 252 项断言。需要完整内容目录（至少含红楼梦、金瓶梅、变形记及导读、君主论）：

```sh
npm run e2e                                  # 默认取同级 ../books-zh，或设置 BOOKS_DIR
PYTHON=/path/to/python3 npm run e2e          # 默认 python3 未装 playwright 时指定解释器
npm run e2e -- --only test_page_stack.py     # 单个脚本
```

前置与参数见 [`e2e/README.md`](e2e/README.md)。这些用例不进入 `precommit.sh`，也不在 GitHub CI 运行（内容目录 `books-zh` 在 gitee 单仓库，GitHub runner 无法匿名拉取，不做镜像、不配令牌），需要时本地运行。用例只访问本地预览与浏览器 localStorage，不访问外网。用未重新生成 `.gz` 的原样 `books-zh` 目录直接跑全量会因 `.gz` 探测 404 触发「无页面错误」断言失败，先对其运行新版 `build-data`（见 `e2e/README.md`）。

## 移动端 App（`apps/mobile`）

`scripts/build-web.mjs` 从本仓库 `packages/reader-core` 取阅读器运行时（使用已构建的 `app.js` 与 `vendor/ionic.css`，修改 `src/` 后先 `npm run build:reader`）、从外置内容目录取书稿，生成 `apps/mobile/www/`（构建产物不入库）。内容目录通过 `--content` 或 `BOOKS_DIR` 指定：

```sh
cd apps/mobile
npm install
node scripts/build-web.mjs --content <content-dir>
npx cap sync             # 同步到 ios/ 与 android/
npm run build:android    # JDK 21 + Android SDK + Gradle 前置检查后构建 debug APK
npx cap open ios         # 或 npx cap open android
```

示例夹具构建：`node apps/mobile/scripts/build-web.mjs --content fixtures/hongloumeng-mini`。

原生 App 说明见 [apps/mobile/README.md](apps/mobile/README.md)。本机/设备相关的路径（JDK、Gradle 缓存、设备 UDID、adb 等）记录在工作区 `.notes/`，不随仓库分发。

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
  <repo>/dist/wenxpro-dsh-books-reader-<version>.tgz \
  <repo>/dist/wenxpro-dsh-books-reader-client-<version>.tgz
```

把 `<repo>` 替换为本仓库的本地路径、`<version>` 替换为当前版本（见根 `package.json`）。包名保持 `@wenxpro/dsh-books-reader` / `@wenxpro/dsh-books-reader-client`，profile `dsh.profile.bundles` 无需改动。`booksDir` 在 profile `cordis.patch.yml` 或「书房」面板/「插件 → 书房」中设置，指向任意内容目录根（`data/library.json` 或旧 `reader/data/library.json` 均可）。

## 真实宿主回归

前置：Desktop DSH 以调试端口启动、profile 已安装当前版本包，且 `books-reader.booksDir` 指向夹具 `fixtures/hongloumeng-mini`。

```sh
open -na "DeepSeek Harness" --args --remote-debugging-port=9333
node scripts/e2e-host.mjs
```

脚本验证主题桥/样式顺序、2 本书书架、卷首正文与 2 处跨书关联、解读气泡、导读节选、设置抽屉、PWA 隐藏、宿主 Light/Dark 切换与 `books-reader-host/1` postMessage 刷新，并在结束时恢复宿主主题与阅读器状态。

没有 Desktop DSH 环境时，可在有环境的机器上按 [`docs/manual-regression.md`](docs/manual-regression.md) 手动核对嵌入场景；iPad / iPhone 真机的弹层手势、软键盘避让、长按选区菜单与原生朗读也在同一份清单中。

## 发布

- 提升版本：同步修改根 `package.json`、四个 `packages/*/package.json`（以及 `reader-core/host-manifest.json` 的 `version`、`reader-core/package.json` 对契约包的依赖版本）与 `apps/mobile`（`package.json`、`package-lock.json`、iOS `MARKETING_VERSION`、Android `versionName`）；`validate-packages.mjs` 校验版本一致，`check-release-version.mjs vX.Y.Z` 校验 tag 与根/四包版本。
- 推送 tag `vX.Y.Z` 触发 `.github/workflows/release.yml`：完整校验 → tag 校验 → 打包四个 tarball → GitHub Release；配置 `NPM_TOKEN` 时发布四个包到 npm。该流水线不构建移动端原生 App；移动端版本号随根版本同步，但 `build:web` / `cap sync` / Xcode 与 Android 签名构建仍需按 [`apps/mobile/README.md`](apps/mobile/README.md) 在本地或带平台工具链的流程完成。
- push/PR 触发 `.github/workflows/verify.yml`（与 `precommit.sh` 等价的只读校验）。Playwright e2e 不在 CI 运行，本地按需执行（见上文端到端回归）。
