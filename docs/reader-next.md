# 阅读器下一步：划线交互与 Vite 构建

> 状态：设计记录（2026-12-19，2026-12-20 定稿划线交互，2026-12-22 视觉与颜色分类、页面栈）。§1 已实现为「原生选区 + 菜单划线 + 5 色纸感高亮」（`2026.12.22e`），§4 页面栈已实现（`2026.12.22f`）；§2 Vite 与 §3 Vue 3 + Vant 4 尚未开始。

## 1. 划线 / 笔记交互：原生选区 + 菜单划线（2026-12-20 定稿）

### 背景与演进

- 初始方案在普通阅读选区出现时直接弹贴近选区的 `.selection-bar`（划线 / 写笔记），与 iPad 系统选区菜单（拷贝 / 查询 / 翻译 / 分享）位置冲突；普通复制 / 查词选字也会误弹划线入口。
- 中间实现过「显式划线模式 + 底部模式条」（`2026.12.20a/b/c`），再改为「点句子直接划线 + 跨段拆条」（`2026.12.20d`）。真机反馈：步骤多、点句范围不准或过长、长按拖手柄跨段仍不好用。相关模式 UI 与点句逻辑已全部移除（顶栏划线按钮、底部模式条、点句切分、旧顶栏「笔记与划线」列表入口）。
- 最终定稿：取消划线模式，回归系统原生选区；iPad App 在系统选区菜单里增加「划线 / 写笔记」，Web / PWA / Android 等无原生菜单能力的环境用底部选区工具条兜底。

### 最终交互

1. **普通阅读直接选字**：长按 / 拖动系统选区与手柄，不再需要先进入任何模式；跨段由系统选区自然支持。
2. **iPad App（原生选区菜单）**：
   - `SelectionMenuPlugin.swift` 同时接两套 `WKContentView` 菜单构建入口，保留原始实现并在系统菜单（拷贝 / 查询 / 翻译 / 分享）前插入两个 `UIAction`：「划线」「写笔记」：
     - iOS 16–25：`editMenuInteraction(_:menuForConfiguration:suggestedActions:)`，在原 `suggestedActions` 前追加；
     - iOS 26+（含 iPadOS 27）：`buildMenuForWebViewWithBuilder:`，用 `UIMenu(options: [.displayInline])` 把两个动作插到 `UIMenuBuilder` 的 `.root` 最前面（旧委托方法在新系统上已不存在，只挂旧入口会 `installed=false`）；
   - 动作通过 `window.__selectionMenuAction('highlight' | 'note')` 回调网页端；网页端 `pendingSelection` 在选区收起后保留约 800ms，确保系统菜单点击能命中选区快照；
   - 输入框 / 文本域保持系统原生粘贴 / 全选菜单，不插入自定义项；
   - 白话模式下 JS 调用 `setActionsEnabled(false)`，原生菜单不插入划线动作；直接触发动作时提示「白话模式不支持划线，请先切换到原文或对照」；
   - 原生菜单「划线」使用上次用过的颜色（`localStorage['books-zh:highlight-color']`，默认 `amber` 琥珀黄）；换色在点已有高亮的操作面板里完成；`写笔记` 新建的划线也沿用上次颜色；
   - 原生入口不可用（旧系统 / 方法未找到 / 旧版插件缺少 getStatus）时 `hasNativeMenu()` 返回 false，自动回退底部工具条。
3. **Web / PWA / Android / 原生回退（底部选区工具条）**：
   - 正文选区出现固定底部工具条：状态「已选：“…”」+ 5 个颜色点（琥珀黄 / 珊瑚粉 / 鼠尾草绿 / 雾蓝 / 藕紫，**点色点即用该颜色划线**）+「复制 / 写笔记」；未选中或选区在正文外隐藏；白话模式不显示；
   - 色点直接划线并记住本次颜色；「写笔记」新建时沿用上次颜色；复制保留选区与工具条；划线 / 写笔记后清除选区并隐藏工具条；点击工具条按钮有约 450ms 选区同步宽限期，避免系统先收起选区；
   - 工具条出现时正文增加底部留白，toast 抬到工具条上方；朗读条可见时工具条上移避让；320 宽不溢出。
4. **已有划线**：
   - 点击正文已有高亮弹出底部操作面板（标题「划线」）：引用（纸页摘录，跨段整组合并换行）、已有笔记预览（小标签「笔记」+ 普通小字）、「划线颜色」5 色点（换色整组同步并记为下次默认色）、分组操作「写笔记 / 编辑笔记」「复制」「删除划线」；
   - 编辑笔记进入笔记面板（写笔记 / 编辑笔记），保存后关闭；「复制」复制整组引用并关闭面板；「删除划线」整组删除并刷新正文，toast「已删除划线 · 点此撤销」（跨段为「已删除整组划线 · 点此撤销」）约 5 秒内可点此按原 id / 笔记 / 颜色 / groupId 恢复整组；
   - 写笔记 / 编辑笔记面板同样有「划线颜色」5 色点：新建笔记时选色只更新引用预览、保存时生效（沿用上次色）；编辑已有划线时换色立即生效并整组同步；
   - 旧顶栏「笔记与划线」列表入口已移除（顶栏保持 返回 / 标题 / 朗读 / 书签 / Aa）；「笔记与划线」列表放在阅读设置页入口（显示当前书 `共 N 条` / `暂无`），面板内：
     - 颜色筛选 chips：「全部」+ 5 色（各带色点与条数，0 条置灰；换行排列不隐藏）；按颜色筛选时面板小标题仍显示全书总数；
     - 跨段整组（同 `groupId`）合并为一条：引用换行合并、段落范围显示「第 1–3 段」、笔记预览；单段 / 旧记录各自一条，按章 / 段 / 起点排序；
     - 点卡片跳回正文对应章与段落（`?p=` 路由并复用 `is-jump-target` 段落定位提示）；
     - 空态提示「还没有划线或笔记…」与筛选空态「这个颜色还没有划线，换一个颜色看看。」；
     - 范围：阅读设置入口显示当前书（所有版本）；**书架顶栏**新增「笔记与划线」图标（`data-action="open-all-annotations"`）打开全部书籍列表（按书架 / 版本顺序，卡片元信息带书名，筛选计数跨书汇总）；阅读页顶栏仍无旧笔记入口；
     - 分类名称：设置页「划线分类名称」可编辑 5 色名称（默认色名，最多 8 字，留空回退默认；可用「恢复默认」）；名称存 `localStorage['books-zh:highlight-color-names']`，不进入备份；列表筛选 chips、选区工具条色点提示、操作面板 / 笔记面板色点提示（`aria-label` / `title`）同步使用自定义名称。
5. **保存反馈**：新划线 / 新建带笔记划线保存后 toast 可点「撤销」（约 5 秒）仅删除刚创建的一组，不改阅读位置；重复区间提示「这段文字已经划线 · 点此查看」，点 toast 打开已有划线操作面板；编辑已有笔记保存不提供撤销。
6. **跨段、颜色与数据兼容**：
   - `annotations` 增加 `color` 字段：`amber`（默认）/ `rose` / `sage` / `sky` / `lilac`，5 色纯视觉不赋予语义；旧记录 / 缺省 / 未知值归一化为 `amber`；`setAnnotationColor` 换色；
   - 跨段划线按段落拆成多条记录，可选字段 `groupId` 关联整组；同一组共用同一颜色，整组换色、整组笔记同步、整组删除 / 撤销 / 重复检测；
   - 段首尾空白在选区映射时去除；跨段复制以换行连接；
   - `normalizeAnnotation` 保留 `color` 与 `groupId`；备份 v2 导出 / 导入保留两字段，v1 兼容；阅读状态 localStorage key 不变；上次用色 `books-zh:highlight-color` 单独存储、不进入备份。
7. **设置页**：移除旧「划线系统菜单：屏蔽 / 保留」与自检状态行（不再有屏蔽概念）；原生菜单增强默认生效，不可用时自动回退工具条。
8. **视觉（`2026.12.22b` 定稿，`2026.12.22c` 补全面板选色与删除撤销）**：
   - 正文高亮：**纸感淡高亮**——低饱和纯色半透明（无渐变、无圆点），圆角 3px、换行按片段绘制；带笔记只加 1.5px 同色系细下划线；
   - 5 色变量 `--hl-amber / rose / sage / sky / lilac`（浅色 / 深色各一套）通过 `data-color` 统一映射到正文高亮、纸页引用左侧线与色点；
   - 点已有高亮的操作面板：**纸页摘录**引用（无底色卡片，宋体引文 + 左侧随色细线）、笔记正文（小标签「笔记」+ 普通小字，无白卡）、「划线颜色」5 色点（选中态外圈 + 白点）、分组卡片操作列表（「编辑笔记 / 写笔记」「复制」带图标，删除划线单独一组红色）；
   - 写笔记 / 编辑笔记面板：纸页摘录引用、划线颜色 5 色点、小标签「笔记」、圆角输入框与聚焦光环；底部右侧为主按钮「保存」（按内容宽度，不占满整行），编辑已有划线时左侧为红色文字链接「删除这条划线」；
   - 底部选区工具条：状态前色点圆点 + 5 个颜色色点（点色点即划）+ 复制 / 写笔记；非法选区为灰点；可点 toast 末尾加 `›` 提示可点。

### 验证

- 单测：`selection-bar.test.mjs`（划线允许模式、工具条状态、摘录截断、5 色色名 / 默认色、纸感高亮 / 纸页摘录 CSS 静态检查）、`selection-menu.test.mjs`（适配层、原生回调、色点工具条、换色面板、Swift 静态检查）、`state-markdown.test.mjs`（`color` 默认与白名单、换色、`groupId`、备份兼容）。
- Playwright WebKit（`/tmp/test_redesign.py` 79 项 + `/tmp/test_annotations_list.py` 22 项 + `/tmp/test_names_global.py` 21 项）：Web 工具条（选中出现、5 色点直选、复制保留、写笔记沿用上次色、撤销、重复区间、操作面板写笔记 / 复制 / 删除 / 换色、跨段拆条与整组颜色、白话 / 正文外不显示、320 布局）；原生菜单模拟（选中不显示工具条、`__selectionMenuAction` 划线 / 写笔记、默认色与上次用色、选区收起后暂存命中、跨段、白话禁用动作、原生回退）；原生入口失败自动回退工具条。
- 真机：iPad 安装启动、`SelectionMenu status` 日志与手动长按菜单（系统菜单同时出现 划线 / 写笔记 / 拷贝 / 查询 等）确认记录见工作区 `.notes/ios-device/README.md`；用户确认「这样蛮好」。
- 视觉回归（`2026.12.22e`）：Playwright WebKit 74 项通过；截图核对 iPad 纸感高亮、纸页摘录操作面板（5 色点）、编辑笔记面板与 390 / 320 宽色点工具条。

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

## 4. 页面栈与系统返回（2026-12-22，`2026.12.22f` 已实现）

### 问题

旧实现所有跳转都是 `<a href="#/...">`（每次压一条历史）或 `location.hash = ...`（翻章也压栈），「返回目录 / 返回书架」同样是压栈而不是回退。结果是点「返回书架」回到主页后，系统返回手势（iOS 边缘右滑 / 浏览器后退）仍会退回到文章；翻章越多、返回栈越深。

### 设计

语义层级固定为三层：**书架**（`#/`）← **书页**（`#/book/<book>/<edition>`）← **正文**（`#/read/<book>/<edition>/<n>`）。所有站内链接点击与程序跳转按三种策略处理（`lib/router.js` 的 `parentHashForRoute` / `routeLinkMode`）：

- **push（下钻）**：书架 → 书页 / 正文（含继续阅读、搜索、全局笔记列表）、书页 → 正文；只有跨层进入才在历史栈压入一条。
- **replace（同层）**：翻章（上一章 / 下一章、键盘方向键、左右滑动）、目录跳章、正文内笔记列表跳段、书页切换版本、TTS 自动连播换章 / 原生跨章连播跟页；替换当前条目，返回时直接回到进入阅读前的页面，不用一章一章往回退。
- **up（回到父级）**：正文「返回目录」（书页）、书页「返回书架」（书架）。若浏览器上一条记录正是父级，用 `history.back()` 弹出当前条目；否则（从书架「继续阅读」、搜索、全局笔记列表直达正文，或深链直接打开正文 / 书页）用 `replaceState` 把当前条目替换为父级。这样从父级再返回时回到书架，不会又回到文章。
- 找不到的页面（notfound）里的「回到书架」用 replace，避免把错误页留在返回栈里。
- 书页 URL 渲染时规范化为解析后的版本（`#/book/<id>/<edition>`），与正文「返回目录」的目标一致，`history.back()` 才能命中上一条记录。
- 每条由 App 写入的历史记录带 `history.state.bz = { hash, depth, prev, parent }`；`onRoute` 入口的 `ensureHistoryState()` 对外部改 hash / 刷新 / 页面初始加载补全状态。首次以无 hash 地址打开书架时保持地址原样，不强行补 `#/`。
- 嵌入 iframe 时 history 只作用于当前 frame 的 hash 路由；桌面浏览器「前进」仍按标准历史语义可回到之前的正文，这是预期行为。

### 验证

- 单测 `content.test.mjs`：`parentHashForRoute`（read→book→shelf→null）与 `routeLinkMode`（同层 replace / 父级 up / 下钻 push / notfound replace）。
- Playwright WebKit `/tmp/test_page_stack.py` 28 项通过：书架 → 书页 → 正文 → 点「下一回」后系统返回直接回书页、再返回回书架、书架再返回不回文章；正文「返回目录」/ 书页「返回书架」按钮；书架继续阅读直达正文 / 深链进入时返回目录替换为书页再返回书架；切换版本 / 目录跳章 / 键盘翻章同层替换；正文内笔记列表跳段后系统返回回书页。
- 回归：划线相关 Playwright 79 + 22 + 21 项与 `precommit.sh` 全部通过；已构建、安装并启动到 iPad（`2026.12.22f`）。

## 5. 当前状态与下一步

- 已完成：划线交互定稿为原生选区 + 菜单划线 + 5 色纸感高亮 + 分类命名 + 笔记与划线列表（§1，`2026.12.22e`）；页面栈与系统返回（§4，`2026.12.22f`）。
- 待实施：Vite + Vue 3 + Vant 4 技术栈（§2 / §3）尚未改代码。
- 建议实施顺序：
  1. 原生选区菜单划线在 iPad 真机验收（剩桌面端与其它面板 / 备份回归按常规发版验证）；
  2. Vite + Vue 3 挂载壳迁移（行为等价），再逐步接入 Vant 4 组件与主题 token；
  3. 回归独立 Web / PWA、DSH 嵌入、iOS / Android 原生壳与四包发布。
