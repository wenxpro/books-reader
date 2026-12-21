# 阅读器下一步：划线模式与 Vite 构建

> 状态：设计记录（2026-12-19）。§1 划线模式已于 2026-12-20 实现并迭代到 `2026.12.20d`；§2 Vite 与 §3 Vue 3 + Vant 4 尚未开始。

## 1. 划线 / 笔记交互：显式进入划线模式

### 现状问题

- 当前在原文 / 对照模式下，任意选区（长按、拖动）都会触发 `selectionchange` 并弹出贴近选区的 `.selection-bar`（「划线」/「写笔记」）。
- 在 iPad / Android 真机上，长按选字会先触发系统原生选区与菜单（拷贝、查询、翻译、选区手柄）；自绘浮条与系统菜单竞争位置，普通复制 / 查词选字也会弹出划线入口，交互意图混乱。

### 已定方向

- 普通阅读状态下不再因选区自动弹操作条；改为点击阅读页的「划线」入口进入「划线模式」，只在模式内响应选区。
- 不再使用贴近选区的浮动条，改为固定在可视区底部的模式操作条（避开安全区与软键盘，复用 `--keyboard-inset`），避免和系统选区菜单抢位置。
- 系统选区与原生菜单仍交给系统管理，不拦截长按 / 拷贝 / 查询；划线模式只负责把当前选区映射为原文 / 对照原文的段落序号与字符区间。

### 目标流程

1. 阅读页顶栏新增「划线」按钮（仅原文 / 对照模式可用；白话模式隐藏或禁用并提示，沿用「白话不支持按字符区间划线」的规则）。顶栏不再保留旧的「笔记与划线」列表入口，笔记通过点正文已有划线编辑 / 删除。
2. 点击后进入划线模式：顶栏按钮高亮（`aria-pressed`）；底部出现模式条，显示「划线模式 · 点句子直接划线 · 拖动可跨段」与「退出划线」。
3. 用户在正文有两种操作方式：
   - **点一下句子**：直接高亮该句（按中文句末标点切句，行内夹批 / 括注内标点不拆句），保存并退出划线模式；
   - **长按 / 拖动选择文字**：同段或跨段均可；跨段选区按段落拆成多条关联记录（`groupId`），模式条显示选中片段并可操作「复制 / 写笔记 / 划线」。未选中文字或选区不在原文段落内时操作保持不可用。
4. 退出方式：点「退出划线」、再次点顶栏「划线」、路由切换、打开其它面板（目录 / 书签 / 设置 / 备份），或把正文版本切到白话时，退出划线模式并清理选区与模式条。
5. 划线模式按单次操作设计：点句子 / 划线保存成功后回到普通阅读模式；需要继续划线时再次点击顶栏「划线」。
6. 普通模式下系统选字只用于复制 / 查询等，不触发任何划线 UI；点击正文已有高亮仍打开笔记 / 删除面板（保持现有行为）。

### 数据与兼容

- 继续使用现有 `annotations` 结构与字段（`id, bookId, editionId, chapter, paragraph, start, end, exact, note, createdAt, updatedAt`），不改 localStorage key、备份格式 `books-zh-backup` v2 与 v1 兼容规则。
- 同一区间已有记录时不重复创建：点「划线」提示已划线；点「写笔记」编辑该条笔记（沿用现有 `addHighlightFromSelection` 的合并语义）。
- 存量划线在普通阅读模式正常显示，可点击编辑 / 删除；笔记与划线面板、备份导入导出无需迁移。

### 实现要点（后续代码阶段）

- 顶栏增加「划线」入口（`data-action` 名称实现时定）与 `aria-pressed`；引入明确的划线模式状态。
- `onSelectionChange` 仅在划线模式、面板关闭、关系气泡关闭且处于原文 / 对照模式时响应；普通模式不创建、不显示操作条。
- 底部模式条复用安全区与 `--keyboard-inset` 避让；模式条需处理朗读条、底部章节导航和软键盘的遮挡关系。
- 写笔记面板取消返回时：若仍在划线模式内保留模式（选区丢失则回到未选中提示态），保存后退出模式。
- 原 `.selection-bar` 的贴选区定位逻辑废弃或改造成底部模式条；相关测试与真机验证一并更新。

### 已确认细节（2026-12-20 实现）

- 顶栏按钮文案「划线」（荧光笔图标，`aria-label="划线"`），模式条为「划线模式」徽标 + 状态文字 +「退出划线 / 复制 / 写笔记 / 划线」；退出按钮文案「退出划线」。
- 单次操作模式：划线保存（或重复区间提示）后退出；写笔记保存后退出；写笔记取消保留模式并回到未选中提示态。
- 底栏「复制」：与系统选区菜单屏蔽配套，复制合法选区的原文文字到剪贴板，不退出划线模式、不清选区，方便复制一句后继续划；未选中合法选区时禁用。
- 保存后可撤销：新划线 / 新建带笔记的划线保存后，toast 变为可点的「点此撤销」（约 5 秒），只删除刚创建的这一条，不改当前模式、不重开面板；编辑已有笔记保存不提供撤销。
- 重复区间：划线时命中已有同区间标注，退出模式并提示「这段文字已经划线 · 点此查看」，点 toast 打开该条已有的笔记面板（不再只提示而无法直达）。
- 划线模式内文字用统一剪贴板辅助函数复制（优先 `navigator.clipboard.writeText`，失败退回 `execCommand('copy')`），备份文本复制也复用同一入口。
- 白话模式下顶栏按钮置灰（`aria-disabled="true"`，样式降透明度），点击提示「白话模式不支持划线，请先切换到原文或对照」。
- 实现补充（真机选区稳定性）：底栏按钮 `pointerdown/mousedown` 阻止默认并设约 450ms 选区同步宽限期，避免 iOS 点击底栏时系统先收起选区导致待保存选区丢失；拖动选区手柄时在 `touchend` 补一次同步。
- 原生选区菜单：iPadOS 16+ 的系统选区菜单（拷贝 / 查询 / 翻译 / 分享）无法只靠网页 CSS/JS 稳定关闭，因此 iPad App 在 WKWebView 层实现 `SelectionMenu` Capacitor 插件（iOS `apps/mobile/ios/App/App/SelectionMenuPlugin.swift`，JS `lib/selection-menu.js`）：划线模式内屏蔽系统编辑菜单、保留系统选区与拖动手柄，普通阅读与输入框 / 文本域不受影响；独立 Web / PWA 没有这层能力，系统菜单照常出现。Android 原生壳暂未接入，仍显示系统选区菜单。
- 原生插件的回退与自检（`2026.12.20c`）：仅原生 App 的设置页显示「划线系统菜单 · 屏蔽 / 保留」开关，偏好存 localStorage `books-zh:selection-menu`（不进入阅读状态与备份），选「保留」后划线模式也不再开启原生屏蔽，用于系统升级异常时手动回退；设置页通过插件 `getStatus` 显示「原生屏蔽已生效 / 未生效 / 状态未知」，不连电脑也能判断。插件安装改用 `class_replaceMethod` 只替换 `WKContentView` 自身实现，避免改到 `UIResponder` 基类。
- 划线模式内禁用左右横滑翻章与 `ArrowLeft/ArrowRight` 翻章；屏蔽已有划线 / 跨书关联的点击（不弹笔记面板或关联气泡）；桌面端 `Esc` 退出（若笔记面板打开先关面板）。
- 纯状态逻辑与提示文案抽到 `lib/mark-mode.js`（`markModeAllowed` / `markBarState` / `sentenceRanges` / `sentenceRangeAt`），配套 `test/mark-mode.test.mjs`；`sw.js` 预缓存加入该模块。
- 2026-12-20（`2026.12.20d`）交互再调整：
  - **移除顶栏「笔记与划线」列表入口**（含 `openAnnotationsSheet` 与列表样式）；笔记仍通过点正文已有高亮打开笔记面板编辑，面板内「删除这条划线」按组删除；`annotations` 数据与备份不变。
  - **点句子直接划线**：划线模式内单点正文，按点击位置映射到段落原文偏移，用 `sentenceRanges` / `sentenceRangeAt` 取所在句子并整句高亮；保存后退出，toast 可撤销。点已有高亮直接打开该条笔记面板并退出。空白间隙、对照页白话列不响应；普通阅读点正文不触发。
  - **跨段连选**：`selectionContext` 允许起止落在不同原文段落，按段切分为 `segments` 并去掉段首尾空白；选区复制以换行连接，模式条摘录仍折叠空白显示。
  - **跨段存储（保持 `annotations` 字段兼容）**：每个段落仍是一条记录（`paragraph/start/end/exact` 字段不变），同一跨段划线的多条记录共用可选字段 `groupId`；旧记录无 `groupId` 按单条处理，`normalizeAnnotation`、备份 v2 导出 / 导入与状态归一化保留该字段，v1 备份兼容。
  - **整组行为**：点任意一段打开整组合并引用（段落间换行）；编辑笔记同步整组；删除、保存后撤销、重复区间检测均作用于整组；重复区间 toast 可打开整组笔记；跨段写笔记保存后退出并可整组撤销。
  - 底栏仍保留「退出划线 / 复制 / 写笔记 / 划线」四按钮（320 宽不溢出）；底部提示改为「点句子直接划线 · 拖动可跨段」。

### 验收清单

- iPad / Android 真机 + 桌面：普通模式长按 / 选字不出现自定义操作条；点击「划线」后出现模式条，系统选区可用；点句子直接划线、跨段拖动连选、选中后「复制」「划线」「写笔记」可用；整组笔记编辑 / 删除 / 撤销、重复区间查看、退出、路由切换、切白话、横竖屏、朗读条存在时均正常；原生 App 设置页的开关与自检状态可用。
- 已有划线点击编辑 / 删除、跨段组记录（`groupId`）备份 v2 导出 / 导入与 v1 兼容回归通过，无残留测试数据。

## 2. Vite 引入（已定必要，待实现）

### 结论

- 引入 Vite 作为 `packages/reader-core` 的构建工具（开发与打包），替代当前「零构建静态文件直接发布」的方式；组件栈同步定为 **Vue 3 + Vant 4**（见 §3）。
- 迁移分阶段：先让现有页面通过 Vite + Vue 3 构建并保持行为等价，再逐步用 Vue 组件与 Vant 4 替换现有 HTML 模板 / 抽屉 / 设置列表；阅读正文与选区逻辑仍保留原生 DOM 能力。

### 必须保持的契约（硬约束）

- URL / 路径：`/reader/index.html`（独立 Web / PWA）、`/books-reader/reader/index.html`（DSH 插件）、`https://localhost/reader/index.html`（Capacitor iOS / Android）；构建资源使用相对路径，不写死站点根路径。
- 宿主契约 `books-reader-host/1` 与 `host-manifest.json`：入口 `index.html`；样式顺序 `style.css → host/dsh-base.css → theme-ios.css → host/dsh-final.css`；`host/dsh-embed.js` 必须在 `<head>` 同步执行（Vite 默认模块脚本延迟，需保留同步桥接脚本或单独入口，避免 DSH 主题闪烁）。
- `theme-ios.css` 是唯一 iOS 外观来源，`host/*.css` 仍由 `html[data-dsh-embed]` 限定；Vite 拆分 CSS 时保持加载顺序，或保留这些 CSS 为静态文件引用。
- 内容仍来自外置目录（`--content` / `BOOKS_DIR`）；`build-data` 产物 `data/library.json`、`data/relations.json`、`data/search-index.json` 与仓库解耦，阅读器 npm 包不打包书稿与搜索索引。
- 保留 `sw.js` Service Worker 预缓存与离线导航回退、PWA manifest 与图标、`vendor/capacitor.js` 原生桥。
- `host-dsh-server` 与 `server.mjs` 的静态白名单继续只放行声明资源；npm 四包同版本、单 tag 产出四个 tarball 的发布方式不变。

### 迁移步骤（建议）

1. **Vite 基础构建（行为等价）**
   - 在 `packages/reader-core` 增加 Vite 配置与入口；推荐第一阶段**固定产物文件名**（沿用 `app.js`、`style.css`、`theme-ios.css`、`host/*` 等），或产出 asset manifest 并让静态服务 / 白名单消费，避免直接引入哈希文件名破坏现有 `host-contract` 白名单、`host-dsh-server` 路由、`sw.js` 预缓存与测试。
   - 统一各宿主的产物来源：`host-dsh-server` 的内置运行时（`scripts/sync-core.mjs`）、`server.mjs`、`apps/mobile/scripts/build-web.mjs` 均从 reader-core 构建产物复制；保留 `packages/reader-core/package.json` 的 `files` 白名单习惯。
   - 保留 `host/dsh-embed.js` 首屏同步执行与 CSS 顺序；`sw.js` 预缓存清单与版本策略适配构建产物；`manifest.webmanifest`、图标、`vendor/` 仍随包发布。
   - `scripts/precommit.sh`、CI 与发布烟测增加 Vite 构建及产物一致性检查；同步更新 `README.md`、`docs/host-contract.md`、`packages/reader-core/README.md`、`apps/mobile/README.md`。
2. **哈希与缓存策略（后续可选）**
   - 若启用文件名哈希，由构建 manifest 驱动 `host-contract` / 静态路由白名单与 Service Worker 预缓存清单；保留入口 `index.html` 与内容数据 URL。

### 预计影响文件

- reader-core：`index.html`、`app.js`、`style.css`、`theme-ios.css`、`host/*`、`vendor/capacitor.js`、`sw.js`、`manifest.webmanifest`、`package.json`、`server.mjs`、`host-manifest.json`、`test/*`；
- 宿主：`packages/host-contract/index.js`、`packages/host-dsh-server/src/index.js`、`packages/host-dsh-server/lib/reader-core`（生成物）、`scripts/sync-core.mjs`；
- 移动端：`apps/mobile/scripts/build-web.mjs`，以及 Capacitor `ios` / `android` 的 public 资源同步（`cap sync` 流程不变）；
- 工程：根 `package.json`、`scripts/precommit.sh`、`scripts/validate-packages.mjs`、`scripts/smoke-clean-install.mjs`、GitHub Actions。

### 风险

- 资源命名 / 顺序变化导致 DSH 嵌入主题闪烁或白名单 404；
- Service Worker 旧缓存残留（外壳与正文缓存版本需同步升级）；
- 原生 App 打包目录与 DSH 内置运行时不同步；
- 与划线交互重构并行时需分阶段回归：先保证行为等价，再改交互。

## 3. 样式与组件方案（已定：Vue 3 + Vant 4，待实现）

- 现状：原生 CSS + 设计令牌（`style.css`、`theme-ios.css`、`host/dsh-*.css`），组件为 HTML 模板 + 原生事件，无框架 / UI 库依赖。
- **已定选型**：Vite + **Vue 3 + Vant 4**。
- **Vant 4 是否还需要额外引入移动端组件**：不需要。Vant 4 包本身已包含移动端组件（SearchBar、Popup、ActionSheet、Dialog、Cell / List、Field、Button 等）与 `van-icon` 图标，没有单独的「移动端组件包」或图标包。运行时依赖 `vue` + `vant`；Vite 构建还需要 `vite`、`@vitejs/plugin-vue`。
- **样式引入方式**（实现时二选一）：
  - 完整引入：`import 'vant/lib/index.css'`，简单直接，CSS 体积略大；
  - 按需引入（Vant 4 推荐）：`unplugin-vue-components` + `@vant/auto-import-resolver`，在 `.vue` 模板中使用组件时自动引入组件与样式。如还要自动导入函数式 API，可再加 `unplugin-auto-import`；注意 `showToast / showDialog / showNotify / showImagePreview` 等函数式组件的样式不会被组件解析器自动引入，需要单独 `import 'vant/es/toast/style'` 等。项目现有自绘 Toast / 抽屉可优先保留或后续统一，避免重复体系。
- **主题适配**：用 Vant `ConfigProvider` 与 `--van-*` CSS 变量映射到现有 iOS / DSH 设计 token，不引入第二套视觉风格。
- **移动端适配**：Vant 4 默认使用 375 设计宽度的 px 样式；项目现有响应式布局、`env(safe-area-inset-*)` 与 `--keyboard-inset` 继续复用。**默认不引入** `postcss-px-to-viewport` / rem 适配，避免影响现有 px 响应式布局与 iPad 宽屏；确需缩放时再单独评估。
- **路由与状态**：Vue Router、Pinia 不是 Vant 必需依赖；现有 hash 路由与状态模块可先保留，后续按组件化需要再决定是否引入。
- **约束**：Vant 默认样式需通过 token 覆盖，保持独立 Web / DSH / iOS 外观一致；新增依赖纳入移动端打包与四包发布回归；使用 Vue 3 对应的 Vant 4（不使用 Vant 2）。
- **待确认细节**：Vant 完整引入 CSS 还是按需自动引入；是否同时引入 `unplugin-auto-import`；Vant 组件替换范围与节奏（先搜索 / 抽屉 / 设置列表，还是逐步全量）。

## 4. 当前状态与下一步

- 已完成：划线模式交互（§1，2026-12-20，迭代至 `2026.12.20d`，见上文「已确认细节」与验收清单）。
- 待实施：Vite + Vue 3 + Vant 4 技术栈（§2 / §3）尚未改代码。
- 建议实施顺序：
  1. 划线模式交互已在 iPad / Android 真机验收（剩桌面端与其它面板 / 备份回归按常规发版验证）；
  2. Vite + Vue 3 挂载壳迁移（行为等价），再逐步接入 Vant 4 组件与主题 token；
  3. 回归独立 Web / PWA、DSH 嵌入、iOS / Android 原生壳与四包发布。
