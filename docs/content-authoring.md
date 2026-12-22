# 内容目录与书稿格式规范

`books-reader` 不内置书稿。它读取一个**外部内容目录**（content directory），把其中的书稿、白话译文、书页说明和跨书关联生成阅读器清单。本文是内容作者与维护者的单一规范；示例见 [`fixtures/hongloumeng-mini/`](../fixtures/hongloumeng-mini/)。

## 1. 目录结构

```text
<content-dir>/
├── <书目录>/                 每本书一个顶层目录（目录名任意，推荐用书名）
│   ├── book.json             书与版本元数据（必需）
│   ├── README.md             书页说明（可选，通过 book.json.links 暴露）
│   ├── 进度.md / 笔记/        内容仓库自己的阅读辅助（可选，阅读器不解析）
│   ├── <版本目录>/           原文分回 Markdown（目录名由 book.json.editions[].dir 指定）
│   │   ├── 000-卷首.md       可选前置文件；不进入章节清单
│   │   ├── 001-第一回-....md
│   │   └── ...
│   └── <白话目录>/<版本目录>/ 白话译文（可选，与原文同名；默认目录「白话」）
├── links/                    跨书关联源数据（*.jsonl 每行一条，或 *.json）
└── data/                     生成物（勿手改）
    ├── library.json          阅读器清单（章节、链接、统计）
    ├── relations.json        校验并解析后的跨书关联
    ├── search-index.json     全文搜索索引（按段落文本；阅读器打开搜索时按需加载）
    └── public-notes/         公共笔记发布包（可选；build-data --notes <books-notes> 复制，manifest.json + 每书 *.json.gz）
```

- 顶层只有带 `book.json` 的目录会被识别为书；`data/`、`links/`、`reader/`、`node_modules/`、`skills/`、`原文/` 与隐藏目录会被跳过。
- 生成物 `data/library.json` 与 `data/relations.json` 由 `build-data` 写入，不要手工编辑；修改书稿、`book.json` 或 `links/` 后重新生成。
- 内容目录与阅读器运行时可分离部署：独立站把内容放在站点根（`data/` 与书目录）、阅读器挂到 `/reader/`；DSH 插件只需把 `booksDir` 指向内容目录；移动端 App 在构建时把内容复制进 `www/`。
- 兼容旧布局：如果内容目录只有 `reader/data/library.json`（没有顶层 `data/library.json`），也会被识别，此时清单与 `relations.json` 同在该 `reader/data/` 下。新内容请统一使用顶层 `data/`。

## 2. `book.json` 字段

```json
{
  "id": "example-book",
  "title": "示例书",
  "author": "作者",
  "era": "朝代/时代",
  "type": "primary",
  "unit": "回",
  "plainDir": "白话",
  "order": 10,
  "blurb": "一句话简介，显示在书架卡片与书页。",
  "about": ["related-book-id"],
  "links": [
    { "label": "阅读指南", "href": "../example-book/README.md" }
  ],
  "editions": [
    {
      "id": "main",
      "dir": "正文",
      "name": "通行本",
      "fullName": "示例书（通行本）",
      "recommended": true,
      "note": "版本说明（可选）。"
    }
  ]
}
```

| 字段 | 必填 | 默认 | 说明 |
|---|---|---|---|
| `id` | 是 | — | 书 ID，所有书唯一；用于路由 `#/book/<id>`、关联锚点与备份。 |
| `title` | 是 | — | 书名。 |
| `author` / `era` | 否 | `""` | 作者、时代，显示在书架/书页。 |
| `type` | 否 | `primary` | `primary`（原著）、`commentary`（解读/导读）、`reference`（资料）；书架会显示「解读/资料」标签。 |
| `unit` | 否 | `章` | 章节单位（如 `回`、`篇`），用于目录分组与界面文案。 |
| `plainDir` | 否 | `白话` | 白话译文目录名（位于书目录下）。 |
| `order` | 否 | 无 | 数字，书架排序升序；无 `order` 的排在后面，再按书名拼音。 |
| `blurb` | 否 | `""` | 简介。 |
| `about` | 否 | `[]` | 关联作品 ID 列表（解读类书指向原著），用于书架/书页标签。 |
| `links` | 否 | `[]` | 书页底部说明链接，见下。 |
| `editions` | 是 | — | 至少一个版本；每项见下。 |

`links` 项：`{ "label": "显示文字", "href": "../<内容目录内路径>" }`。`href` 必须相对阅读器文档、以 `../` 开头，且指向内容目录内的安全路径（如 `../example-book/README.md`）。只有这里声明的文件会进入服务端可访问白名单；根目录 `README.md`、`book.json`、`links/` 源数据不会被服务端直接暴露。

`editions` 每项：

| 字段 | 必填 | 说明 |
|---|---|---|
| `id` | 是 | 版本 ID，书内唯一；用于路由 `#/book/<bookId>/<editionId>`。 |
| `dir` | 是 | 原文分回 Markdown 所在目录（相对书目录）。 |
| `name` | 是 | 版本显示名（如「脂评汇本」）。 |
| `fullName` | 否 | 版本全名，默认取 `name`。 |
| `recommended` | 否 | 是否推荐版本（每本书最多一个推荐版本；未设置时取第一个）。 |
| `note` | 否 | 版本说明。 |

## 3. 原文分回 Markdown

- 文件名：`<版本目录>/NNN-<说明>.md`，`NNN` 为三位数字（`001`–`999`），按编号排序。`000-*.md` 不进入章节清单（可作为卷首/前置材料保留）。
- 章节编号必须从 1 连续到 N，中间不能缺号或重复。
- **首行必须是一级标题**：

  ```markdown
  # 第一回　甄士隐梦幻识通灵　贾雨村风尘怀闺秀
  ```

  阅读器按第一个全角空格 `　` 把标题拆成 `label`（如「第一回」）与 `name`（如「甄士隐…」）。如果标题没有全角空格：`label` 变成 `第N<unit>`，整行作为 `name`。夹具中的卷首文件命名为 `001-卷首.md`、首行 `# 卷首　戚蓼生序 · 甲戌本凡例`，因此显示为第 1 条「卷首」。
- 标题之后、至 `---` 之前的内容按 Markdown 段落解析（`tools/build-data.mjs` 依赖 `lib/markdown.js` 的 `parseChapterMarkdown`）：
  - 空行分段；同一段内的连续非空行用换行连接；
  - 以 `>` 开头的引用行会跳过（常用于版本说明、上下文提示）；
  - 遇到单独一行 `---` 立即截断，之后的目录/上一回/下一回导航不进入正文；
  - 标题行本身不作为正文段落；段落索引 `paragraph` 从 0 开始，关联锚点与书签都以它为准。
- 不要在 H1 前放任何非空行（否则 H1 不会被识别为标题）。

## 4. 白话译文

- 位置：`<书目录>/<plainDir>/<版本目录>/`，默认 `<plainDir>` 为 `白话`；文件名与原文**完全同名**。
- 构建时逐章校验：
  - 白话与原文的 H1 标题必须一致；
  - 段落数必须与原文一致，顺序逐段对应，不合并、不删除；
  - 译文不允许空段落。
- 原文含脂批夹注（如 `【甲戌侧批：…】`）时，白话只译正文、不含批语；不对脂批做翻译。阅读器在设置中选择「原文 / 白话 / 对照」，白话与对照模式使用译文；朗读时会跳过 `【…】` 脂批夹注。
- 某一回没有同名白话文件时，该回只显示原文；不影响构建。

## 5. 跨书关联（`links/`）

源数据放 `<content-dir>/links/` 下，支持 `*.jsonl`（每行一条 JSON，空行与 `#`/`//` 开头行忽略）或 `*.json`（顶层数组或 `{ "relations": [...] }`）。一条记录：

```json
{
  "id": "rel-example-001-01",
  "kind": "plot",
  "label": "卡片标题",
  "note": "可选说明文字",
  "from": {
    "book": "example-book",
    "edition": "main",
    "chapter": 1,
    "paragraph": 2,
    "exact": "要划线的原文片段",
    "prefix": "可选前文约束",
    "suffix": "可选后文约束"
  },
  "to": {
    "book": "example-commentary",
    "edition": "main",
    "chapter": 1,
    "paragraph": 0
  }
}
```

- 字段：`id` 必需且全局唯一；`kind` 可选（默认 `commentary`；常用 `theme` / `character` / `plot` / `commentary` / `allusion` / `textual` / `reading`）；`label`、`note` 可选。
- `from` / `to`（也接受旧写法 `source` / `target`）是两端锚点，每端必须指向内容目录里存在的书、版本、章节、段落下标（`paragraph` 从 0 开始，不能越界）。
- 锚点字段兼容两种命名：`book`/`bookId`、`edition`/`editionId`。
- `exact` 可选：在目标段落中查找该精确子串；出现多处时需用 `prefix`/`suffix` 约束到唯一一处，否则构建报错。`exact` 为空/省略表示整段关联（气泡显示整段，不划波浪线）。
- 构建校验通过后输出到 `data/relations.json`：每端展开为 `{ bookId, editionId, chapter, paragraph, start, end, exact, excerpt, text }`；阅读器在原文段落定义侧渲染蓝色波浪线/「解读」标签，点开在气泡中显示另一端全文。
- 修改书稿段落后，原来的 `paragraph` 下标或 `exact` 可能失效；重新运行 `build-data` 会直接报错并指出失败的关系 ID 与锚点。

## 6. 生成内容清单

```sh
node packages/reader-core/tools/build-data.mjs --root <content-dir>
```

- 在 `books-reader` 仓库根目录执行；`--root` 可指向任意内容目录（也可写 `--root=<dir>`）。
- 成功会写入 `<content-dir>/data/library.json`、`relations.json` 与 `search-index.json`（及同名 `.gz` 旁路压缩文件，阅读器优先拉 `.gz` 解压，失败回退原 JSON），并打印每本书的章节数、总字数、关联条数与搜索索引状态。
- `--notes <books-notes 仓库目录>`（可选）：把该仓库 `packs/manifest.json` 及其声明的按书 `.json.gz`（全量包与精选包）复制到 `<content-dir>/data/public-notes/`；不传时保留已有 `data/public-notes/` 不动。公共笔记格式、贡献与精选规则见 books-notes 仓库的 `docs/schema.md` 与 `CONTRIBUTING.md`；阅读器只读消费发布包，锚点在构建侧校验。已有内容目录重新运行 `build-data` 即可补齐 `.gz`；不补齐时阅读器仍走原 JSON，功能不变。
- 任何结构错误（缺 book.json 字段、章节编号不连续、缺 H1、白话段落数不一致、锚点越界/匹配不到/多处匹配、JSON 语法错误、ID 重复等）都会以非零退出码终止，不写入半成品。
- `library.json` 里每章记录 `n / label / name / file`（有白话时增加 `plainFile`）；`file`/`plainFile` 是相对阅读器入口的 `../<内容目录内路径>`，由服务端映射到内容文件，不要手改这些路径。
- 清单另记录每版 `chapterCount`、`totalChars`（汉字数）与每 10 章一组的 `groups`。
- `search-index.json` 结构为 `{ version: 1, generatedAt, books: [{ id, title, editions: [{ id, name, chapters: [{ n, label, name, paragraphs: [...] }] }] }] }`：只保存解析后的段落原文与定位信息，不保存 Markdown 标记/白话/关联；阅读器在书架点击搜索时按需加载，通过 `searchContent()` 做忽略大小写的多词 AND 子串搜索（空格分隔多个词），结果按相关性排序（词频 × 稀有度 × 篇幅归一，文档频率查询时统计），点击结果跳到对应章节段落。索引大小约等于正文段落文本量，静态托管可开启 gzip/brotli。索引范围仅各版本章节正文（清单 `chapters`）：`000-` 开头文件不进入清单，`links` 指向的 README / 阅读指南等文档也不入索引，因此这类序文不可搜索（完整书库如此）；夹具中的卷首本身是正式章节，故可搜索。需要可搜的序文时，将其建成正式章节而非 `000-` 文件。
- 缺少 `search-index.json` 时阅读器仍可正常阅读与关联，只是搜索面板提示索引不可用；重新运行 `build-data` 即可生成。

## 7. 本地预览与各端使用

```sh
# 本地 Web / 局域网（手机同一 Wi-Fi）
node packages/reader-core/server.mjs --content <content-dir> --port 8787
# 或：BOOKS_DIR=<content-dir> PORT=8787 node packages/reader-core/server.mjs
```

- `server.mjs` 与 DSH 服务端使用同一套 `host-contract` 校验与白名单：只放行清单/关联/搜索索引、章节、白话与 `book.json.links` 声明的文件；路径穿越、符号链接逃逸与未声明文件返回 404。
- **DSH 插件**：设置里的「书库目录 / `booksDir`」指向 `<content-dir>` 根目录；`/books` 命令与 `data/library.json` 自动识别新布局与旧 `reader/data/library.json` 布局。
- **原生 App**：在 `apps/mobile` 执行 `node scripts/build-web.mjs --content <content-dir>`（或 `BOOKS_DIR=<content-dir>`）生成 `www/` 后再 `cap sync`/打包。
- **独立静态站**：把 `reader-core` 运行时放到 `/reader/`，把内容目录放到站点根（内容 `data/` 与书目录）；阅读器通过相对 URL `data/library.json`、`data/relations.json` 与 `../<内容路径>` 取内容。

## 8. 新增一本书的最小流程

1. 在内容目录新建 `<书目录>/`，写 `book.json`（至少 `id/title/editions`）。
2. 在 `editions[].dir` 指向的目录放 `001-...md`、`002-...md` …，每章首行 `# 第N<unit>　<标题>`。
3. 如需白话：建 `<plainDir>/<版本目录>/` 下同名文件，保持 H1 与段落数逐段一致。
4. 如需说明链接：把文件放在内容目录内，并在 `book.json.links` 用 `../<路径>` 声明。
5. 如需导读/解读：给解读类书建 `book.json`（`type: "commentary"`），在 `links/` 写关联。
6. 运行 `node packages/reader-core/tools/build-data.mjs --root <content-dir>`，再运行下面的测试；失败按报错修到通过。

## 9. 校验与测试

```sh
# 阅读器核心测试（含 fixture 与路由/状态/TTS/主题/协议等）
node --test packages/reader-core/test/*.test.mjs

# 对任意完整内容目录跑内容一致性测试（需设置 BOOKS_DIR；未设置会自动跳过）
BOOKS_DIR=<content-dir> node --test packages/reader-core/test/content.test.mjs
```

`content.test.mjs` 会校验清单结构、`book.json` 与清单一致、每章 H1 与清单一致、全部章节可解析出非空段落、白话逐段对应、跨书关联两端文本与 `exact` 切片、朗读跳过脂批、PWA/Service Worker 预缓存清单等。

## 9.1 阅读器内置能力（与内容相关）

- **全文搜索**：书架页头的搜索按钮打开搜索面板，输入关键词按段落检索（多词 AND、忽略大小写）；结果按书/版本/章节/段落展示摘要并高亮命中词，点击跳到对应章节段落。索引由 `build-data` 生成到 `data/search-index.json`。
- **笔记 / 划线**：在原文或对照的原文段落中选中文字，浮条提供「划线」（高亮选中文字）与「写笔记」（高亮并写笔记）；点击已划线段落可编辑笔记或删除划线。阅读页顶栏的笔记按钮列出当前书的全部笔记/划线，点击跳转、编辑或删除。笔记与划线按书/版本/章节/段落下标与字符区间保存，不改动内容目录。
- **备份与恢复（v2）**：备份文件在原有进度、阅读位置、书签之外增加 `annotations` 数组；导入时按 id 合并，同一 id 取 `updatedAt` 较新者。旧版 v1 备份（没有 `annotations`）仍可导入，按空数组处理；当前设备的外观设置、离线缓存标记与已有继续阅读位置仍不会被覆盖。

## 10. 常见问题

| 现象 | 原因 / 处理 |
|---|---|
| 某书没出现在书架 | 书目录缺 `book.json`、`book.json` 非合法 JSON、缺 `id/title/editions`，或 `id` 重复。 |
| 章节缺失或编号报错 | 文件名不符合 `NNN-*.md`、`000-` 被当章节、或编号不从 1 连续；按报错补齐/改名。 |
| 全书只显示第一段 / 标题为空 | H1 不在首个非空行，或 H1 缺少 `# ` 前缀。 |
| 白话构建报错 | 白话文件不同名、H1 不一致、段落数与原文不一致或出现空段落。 |
| 关联报错「找不到片段/匹配多处/越界」 | 段落下标或 `exact` 过期；修正 `links/` 中的锚点并补 `prefix`/`suffix` 直到唯一匹配。 |
| 书页链接 404 或说明链接打不开 | `links[].href` 未以 `../` 开头、指向内容目录外，或文件不存在；服务端只放行声明过的文件。 |
| 服务端返回 503 | `booksDir` / `--content` 未配置或内容目录无效（缺 `data/library.json` 或清单校验失败）；先用 `build-data` 修好清单。 |
| 搜索提示索引不可用或没结果 | 内容目录缺 `data/search-index.json`：运行 `build-data` 重新生成；确认 `data/` 下已生成且服务端可访问 `reader/data/search-index.json`。 |
| 中文路径不能访问 | 不需要手工转义；阅读器用 `new URL()` 自动编码。文件名避免 `?`、`#`、反斜杠与空字节。 |

## 11. 与宿主契约的关系

`@wenxpro/books-reader-host-contract` 定义并校验了本文用到的机器规则（`validateLibrary`、`toContentPath`、`buildContentAllowList`、清单候选路径等）；DSH 路由、状态 API 与 `postMessage` 协议见 [`docs/host-contract.md`](host-contract.md)。`docs/content-authoring.md` 面向内容作者，宿主接入请看 `host-contract.md`。
