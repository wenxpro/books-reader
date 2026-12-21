# @wenxpro/books-reader-core

`books-reader` 的阅读器内核包（静态 ESM / 零构建依赖）：阅读界面、iOS 主题单一来源、DSH 嵌入模式资源与内容清单构建工具。书稿格式规范见仓库根 [`docs/content-authoring.md`](../../docs/content-authoring.md)。

## 包内文件

```text
index.html               阅读器入口（style.css → host/dsh-base.css → theme-ios.css → host/dsh-final.css，head 同步加载 host/dsh-embed.js）
app.js / lib/            阅读器主程序：路由与页面栈（语义父级 + 下钻压栈 / 同层替换 / 父级弹出，lib/router.js）、进度、书签、备份、朗读、跨书关联、host-bridge.js、selection-bar.js（选区工具条状态与 5 色色名 / 自定义分类名）、annotation-list.js（笔记与划线列表：跨段合并、按书架顺序、按颜色筛选与计数）、selection-menu.js（原生系统选区菜单增强适配层）；annotations.color 存 5 色分类（默认 amber），上次用色存 localStorage books-zh:highlight-color、分类名称存 books-zh:highlight-color-names（均不进备份）
style.css                基础布局与组件样式
theme-ios.css            iOS 外观唯一来源（html[data-ios-theme]，light / white / dark）
host/                    DSH 嵌入模式：dsh-base.css（布局/隐藏项）、dsh-final.css（派生变量）、dsh-embed.js（宿主主题桥）
host-manifest.json       宿主契约（books-reader-host/1）：入口、宿主模式资源顺序、内容 URL 与嵌入协议
lib/search.js            全文搜索纯函数（多词 AND、摘要、命中高亮）
sw.js / manifest.webmanifest / icons   独立 PWA 外壳
server.mjs               本地预览 / 局域网静态服务（--content <内容目录>，依赖 host-contract 校验白名单）
tools/build-data.mjs     从内容目录生成 data/library.json、data/relations.json 与 data/search-index.json
test/                    路由/状态/Markdown/TTS/主题宿主/协议/夹具测试 + content.test.mjs（设置 BOOKS_DIR 时跑完整书稿校验）
vendor/capacitor.js      原生 App 桥接（Capacitor）
```

## 独立 / PWA / 原生 App 用法

本地预览（推荐）：

```sh
# 在 monorepo 根目录；<content-dir> 为任意外部内容目录
node packages/reader-core/server.mjs --content <content-dir> --port 8787
# 或 BOOKS_DIR=<content-dir> PORT=8787 node packages/reader-core/server.mjs
# 夹具预览示例：
node packages/reader-core/server.mjs --content fixtures/hongloumeng-mini
```

服务端在 `/reader/` 托管本包运行时，内容来自 `--content` / `BOOKS_DIR`（必填），支持 `data/library.json` 新布局与 `reader/data/library.json` 旧布局，并按 host-contract 白名单放行内容文件。手机与电脑同一 Wi-Fi 时终端会打印局域网地址。

部署为独立静态站时，把本包运行时放到站点 `/reader/`，把内容目录放到站点根（内容 `data/` 与书目录）；阅读器通过同源相对 URL 取内容：

- `data/library.json`（书目清单）
- `data/relations.json`（跨书关联）
- 章节 `chapter.file`（形如 `../<书目录>/<版本目录>/001-第一回.md`，相对阅读器文档）

`host/dsh-base.css` 与 `host/dsh-final.css` 的全部选择器都以 `html[data-dsh-embed]` 限定，`host/dsh-embed.js` 只在 DSH 宿主同源 iframe 且父页面提供 `--dsw-alias-bg-base` 时启用；独立打开 / PWA / 原生 App 外观与原版一致。

## 从内容目录构建清单

```sh
node tools/build-data.mjs --root <内容目录>
```

内容目录约定（完整字段、Markdown 解析与关联锚点规则见 [`docs/content-authoring.md`](../../docs/content-authoring.md)）：

- 顶层每个带 `book.json` 的目录是一本书（跳过 `data/`、`links/`、`node_modules/`、`reader/` 等）；
- 章节：`<书目录>/<版本 dir>/NNN-<说明>.md`，首行 `# 第N<unit>　标题`（或 `# 卷首　…`）；`000-` 文件不进入清单；
- 白话：`<书目录>/<plainDir>/<版本 dir>/` 下同名文件；H1 与段落数须与原文逐段一致；
- 关联：`<内容目录>/links/*.jsonl|json`；构建时解析 `exact` 锚点并校验；
- 输出 `<内容目录>/data/library.json`、`data/relations.json` 与 `data/search-index.json`（全文搜索索引），其中 `file` / `plainFile` 为 `../<内容目录内路径>`。

阅读器还提供：书架页头全文搜索（按需加载 `search-index.json`）、原生选区 + 菜单划线 / 底部工具条 5 色纸感高亮（点已有高亮换色 / 写笔记 / 复制 / 删除撤销；白话模式不可用）、阅读设置页「笔记与划线」（当前书，按颜色筛选、跨段合并、跳段；分类名称可自定义；书架顶栏可查看全部书籍）、页面栈（书架 ← 书页 ← 正文；同层翻章 / 跳段替换当前记录，回到书架后系统返回不会退回文章）、备份 v2（`annotations`，兼容 v1 备份）。

> 交互与构建调整记录见 [`docs/reader-next.md`](../../docs/reader-next.md)：划线交互、分类命名与页面栈已实现，Vite + Vue 3 + Vant 4 技术栈待实施；当前行为仍以本文为准。

## 宿主模式与协议

`host-manifest.json` 声明宿主需要托管的资源与顺序（由 `@wenxpro/books-reader-host-contract` 校验）：

- 嵌入属性：`data-dsh-embed`、`data-dsh-theme`（light/dark）、`data-ios-theme`；
- 主题桥：`host/dsh-embed.js` 在 `<head>` 同步执行，复制宿主 `--dsw-*` 令牌并监听明暗切换；
- postMessage 协议（`books-reader-host/1`）：
  - 阅读器 → 宿主：`{ source: 'books-reader', type: 'ready', contract: 'books-reader-host/1', version: 1, hash }`
  - 宿主 → 阅读器：`{ source: 'books-reader-host', type: 'refresh', contract: 'books-reader-host/1', version: 1 }` → 阅读器 `location.reload()`（保留章节 hash）。

## 测试

```sh
node --test test/*.test.mjs
# 可选：对任意完整内容目录跑内容一致性测试（未设置 BOOKS_DIR 时自动跳过）
BOOKS_DIR=<内容目录> node --test test/content.test.mjs
```

测试覆盖路由、状态、Markdown、TTS、划线模式状态与样式契约、主题/宿主资源契约、host-bridge 协议、`fixtures/hongloumeng-mini` 示例内容夹具，以及设置 `BOOKS_DIR` 时的完整内容一致性（清单、书稿 H1/段落、白话逐段对应、关联锚点、PWA/Service Worker 预缓存）。
