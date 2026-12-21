# 宿主契约（`books-reader-host/1`）

契约源码在 `packages/host-contract/index.js`，由 `host-contract` 测试、服务端、reader-core 的 `host-manifest.json` 与客户端 bundle 共同遵守。

## 1. 地址与版本

| 常量 | 值 |
|---|---|
| `CONTRACT` | `books-reader-host/1` |
| `BOOKS_JSON_CONTRACT` | `books-reader/1`（`/books --json`，保持 0.1.x 兼容） |
| `ROUTE_PREFIX` | `/books-reader` |
| `READER_ENTRY` | `/books-reader/reader/index.html` |
| `STATUS_ENTRY` | `/books-reader/__dsh/status` |
| `CONTENT_MANIFEST_URL` | `data/library.json`（相对阅读器文档，即请求 `/books-reader/reader/data/library.json`） |
| `CONTENT_RELATIONS_URL` | `data/relations.json` |
| `CONTENT_SEARCH_INDEX_URL` | `data/search-index.json`（全文搜索索引，由 `build-data` 生成） |

## 2. 外部内容目录布局

- 内容目录根（`booksDir`）的布局、清单校验与书稿格式见本文 §2 与 [`docs/content-authoring.md`](content-authoring.md)：
  - 新布局：`<booksDir>/data/library.json`、`data/relations.json`、`data/search-index.json`、`<书目录>/<版本目录>/NNN-*.md`、`<书目录>/README.md` 等书页链接；
  - 旧布局（兼容）：`reader/data/library.json`、`reader/data/relations.json`、`reader/data/search-index.json` 与书稿目录。
- 服务端优先采用 `data/library.json`；两者的 `file` / `plainFile` 仍相对阅读器文档，以 `../` 开头，例如 `../红楼梦/脂评汇本/001-卷首.md` → 内容路径 `红楼梦/脂评汇本/001-卷首.md`。
- `data/library.json` / `data/relations.json` 由 `packages/reader-core/tools/build-data.mjs --root <内容目录>` 生成；`packages/reader-core/server.mjs`（本地预览）与 `apps/mobile/scripts/build-web.mjs`（原生 App 打包）复用同一套 `validateLibrary` / `buildContentAllowList` / `toContentPath`。

`validateLibrary(data)` 校验最小结构：`books` 非空、`book.id` 唯一、`title`、`editions` 非空、版本 `id` 唯一、`chapters` 非空、`chapterCount === chapters.length`、章节 `n` 连续从 1 开始、`label`/`name`、`file`（及可选 `plainFile`）通过 `toContentPath`。

## 3. 路由与内容白名单

- `/books-reader/reader/*`：来自 `host-dsh-server/lib/reader-core/`（由 `scripts/sync-core.mjs` 从 `packages/reader-core` 生成），包括 `index.html`、`app.js`、`vendor/ionic.css`、`style.css`、`theme-ios.css`、`host/dsh-base.css`、`host/dsh-final.css`、`host/dsh-embed.js`、`lib/*`、图标、manifest、sw。
- `/books-reader/reader/data/library.json|relations.json`：映射到外置内容目录的清单/关联。
- `/books-reader/<内容相对路径>`：仅当路径在 `buildContentAllowList(library, manifestPath)` 中才放行（清单/关联、章节原文、白话译文、书页 `links`）。先做安全相对路径检查（`isSafeContentPath`，拒绝 `..`/反斜杠/空字节/查询串），再用 `realpath` 确认目标（含符号链接解析后）仍位于内容目录内；未在清单声明的文件（根 README、`book.json`、`links/` 源数据、`.git/` 等）返回 404。
- 其它规则：只允许 GET/HEAD（其余 405）；路径穿越 400；非 `/books-reader` 404；`/books-reader`、`/books-reader/`、`/books-reader/reader` 302 到 `READER_ENTRY`；未配置/无效内容目录时入口与数据返回 503。

## 4. 状态 API（`/books-reader/__dsh/status`）

`GET` / `HEAD`，`?path=<候选目录>` 仅校验不写入：

```json
{
  "contract": "books-reader-host/1",
  "configured": true,
  "valid": true,
  "booksDir": "/abs/content",
  "reason": null,
  "detail": "",
  "layout": "data",
  "manifestPath": "data/library.json",
  "theme": "reader-core",
  "themeSource": "theme-ios.css",
  "reader": { "package": "@wenxpro/books-reader-core", "version": "0.2.0", "contract": "books-reader-host/1" },
  "runtime": false
}
```

`reason` 取值：`empty`、`not-found`、`missing-library`、`invalid-library`（`detail` 给出首个结构错误），或有效时为 `null`。`layout`：`data` / `legacy-reader`。`runtime` 表示 `/books set` 的本次运行临时目录是否生效（配置页保存新值后自动失效）。

## 5. 嵌入模式与 postMessage 协议

`reader-core/host-manifest.json` 声明：

- 契约：`books-reader-host/1`，版本与 `reader-core/package.json` 一致；
- 样式顺序：`host/dsh-base.css`（主题前）、`theme-ios.css`（唯一外观源）、`host/dsh-final.css`（主题后）；`host/dsh-base.css` 与 `host/dsh-final.css` 所有选择器都以 `html[data-dsh-embed]` 限定；
- 主题桥脚本：`host/dsh-embed.js` 在 `<head>` 同步执行；只有同源 DSH 宿主 iframe 且父页面 `body` 解析出 `--dsw-alias-bg-base` 时才设置 `data-dsh-embed` / `data-dsh-theme` / `data-ios-theme` 并复制 `--dsw-*` 令牌，因此独立打开、PWA、原生 App 无变化；
- 消息（只在同源父窗口间启用，校验 `event.source`、`event.origin`、契约版本）：
  - 阅读器 → 宿主：`{ source: 'books-reader', type: 'ready', contract: 'books-reader-host/1', version: 1, hash }`（每次启动/加载完成发送；错误页发送 `error: true`）
  - 宿主 → 阅读器：`{ source: 'books-reader-host', type: 'refresh', contract: 'books-reader-host/1', version: 1 }` → 阅读器执行 `location.reload()`（hash 原样保留，重载后再次发 `ready`）。

客户端 `BooksViewport` 刷新按钮只发送 `refresh` 命令，不再改 iframe `src`；切换内容目录时仍通过 `?v=<revision>` 重建 iframe 以加载新目录。

## 6. 版本与发布

- 根 `package.json` 与四个 `packages/*/package.json` 版本一致；`reader-core/host-manifest.json` 的 `version` 与 `package` 同步；`reader-core` 对 `host-contract` 的依赖版本与统一版本一致；
- `reader-core` 运行时由 `scripts/sync-core.mjs` 在 `pretest` / `prepack` / CI 中生成到 `packages/host-dsh-server/lib/{host-contract.js,reader-core/**}`（gitignore），不提交重复源码；
- 原生 App 位于 `apps/mobile`（独立 Capacitor 工程，不随四包发版）；`apps/mobile/scripts/build-web.mjs` 从 `packages/reader-core` + 外置内容目录生成 `www/`，构建产物不入库；
- 发布 tag `vX.Y.Z` 由 `scripts/check-release-version.mjs` 校验，四个 tarball 统一产出；DSH 安装服务端 + 客户端两个包即可（服务端 tarball 自带 reader-core 与契约运行时）。
