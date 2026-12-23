# 阅读器演进记录：划线交互、页面栈与 Vue 3 + Ionic 迁移

> 状态：设计记录（2026-12-19，2026-12-20 定稿划线交互，2026-12-22 视觉与颜色分类、页面栈、Vue 3 + Ionic 迁移、工程收尾、Ionic 按需瘦身）。§1 已实现为「原生选区 + 菜单划线 + 5 色纸感高亮」（`2026.12.22e`）；§4 页面栈已实现（`2026.12.22f`）；§2 / §3 已按 **Vite 8 + Vue 3.5 + Ionic 9** 全量替换实现（`2026.12.22g`），原计划的 Vant 4 未引入；迁移时用 `@ionic/vue` 全量入口，§7 已改为 `@ionic/core` 组件按需注册。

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
- Playwright WebKit（`e2e/test_redesign.py` 79 项 + `e2e/test_annotations_list.py` 22 项 + `e2e/test_names_global.py` 21 项）：Web 工具条（选中出现、5 色点直选、复制保留、写笔记沿用上次色、撤销、重复区间、操作面板写笔记 / 复制 / 删除 / 换色、跨段拆条与整组颜色、白话 / 正文外不显示、320 布局）；原生菜单模拟（选中不显示工具条、`__selectionMenuAction` 划线 / 写笔记、默认色与上次用色、选区收起后暂存命中、跨段、白话禁用动作、原生回退）；原生入口失败自动回退工具条。
- 真机：iPad 安装启动、`SelectionMenu status` 日志与手动长按菜单（系统菜单同时出现 划线 / 写笔记 / 拷贝 / 查询 等）确认记录见工作区 `.notes/ios-device/README.md`；用户确认「这样蛮好」。
- 视觉回归（`2026.12.22e`）：Playwright WebKit 74 项通过；截图核对 iPad 纸感高亮、纸页摘录操作面板（5 色点）、编辑笔记面板与 390 / 320 宽色点工具条。

## 2. Vite 构建（已实现：Vite 8 + Vue 3 + Ionic 9，`2026.12.22g`；按需瘦身后体积见 §7）

### 结论

- `packages/reader-core` 已迁移为 Vite 8 应用：入口 `src/main.js`，源码在 `src/`（`App.vue`、`views/`、`components/`、`components/sheets/`、`core/`、`lib/icons.js`），纯逻辑保留在 `lib/`（新增 `lib/chapter-render.js`）。
- 构建输出保持**固定文件名**，不产生带哈希的动态 chunk：
  - `app.js`（单文件 ESM，内联 Vue 3 + Ionic 组件 + 业务代码；刚迁移时为约 1.31 MB / gzip 约 295 KB，§7 按需注册后约 396 KB / gzip 约 118 KB）；
  - `vendor/ionic.css`（`@ionic/core/css/core.css` 等核心样式，约 11 KB / gzip 约 2.5 KB）；
  - `index.html`、`style.css`、`theme-ios.css`、`host/*`、`vendor/capacitor.js` 保持静态原文件不变。
- 构建命令：`npm run build:reader`（等价于 `npm run build -w @wenxpro/books-reader-core`）；根 `package.json` 同时提供 `dev:reader`（Vite watch）。
- 构建产物 `app.js` 与 `vendor/ionic.css` 随仓库提交，`server.mjs` / `sync-core.mjs` / `apps/mobile/scripts/build-web.mjs` / npm `files` 白名单继续沿用固定文件布局（`vendor/` 目录本来就随包复制），四个 npm 包与宿主的发布流程不变。
- `scripts/precommit.sh` 与 `.github/workflows/{verify,release}.yml` 在 `sync-core` 前执行 `npm run build:reader`；CI 额外执行 `git diff --exit-code -- packages/reader-core/app.js packages/reader-core/vendor/ionic.css` 校验提交产物与源码一致。

### 必须保持的契约（均已保持）

- URL / 路径不变：`/reader/index.html`、`/books-reader/reader/index.html`、`https://localhost/reader/index.html`；资源全部使用相对路径。
- `host-manifest.json` 与 `books-reader-host/1` 不变；`index.html` 资源顺序为 `vendor/ionic.css → style.css → host/dsh-base.css → theme-ios.css → host/dsh-final.css`，`host/dsh-embed.js` 仍在 `<head>` 同步执行，避免 DSH 主题闪烁。
- `theme-ios.css` 仍是唯一 iOS 外观源，`host/*.css` 仍以 `html[data-dsh-embed]` 限定；DSH 嵌入下的主题行隐藏、host 令牌覆盖（新增 `ion-modal.sheet-modal` 的 DSH 背景/圆角变量）保持。
- 内容仍来自外置目录；`build-data` 产物与仓库解耦；`sw.js` Service Worker 预缓存清单新增 `./vendor/ionic.css`、`./lib/chapter-render.js` 并同步版本号；PWA manifest、图标、`vendor/capacitor.js` 不变。
- 原生 App 构建零改动：仍由 `scripts/build-web.mjs` 复制 reader-core 运行时（含构建好的 `app.js` 与 `vendor/ionic.css`）到 `apps/mobile/www`；iOS `SelectionMenuPlugin.swift`、Android `MainActivity` 键盘 inset 桥、原生 TTS 插件均不变。

## 3. 样式与组件方案（已实现：Vue 3 + Ionic 9，未引入 Vant 4；当前按需注册方式见 §7）

- **最终选型**：Vite 8 + Vue 3.5 + Ionic 9（迁移时用 `@ionic/vue` 9.1.1 的 `IonicVue` 插件、`mode: 'ios'`；§7 改为直接依赖 `@ionic/core` 9.1.1 并只注册实际使用的三个组件）+ 现有 CSS 设计令牌。原计划的 Vant 4 未引入：Ionic 已覆盖底部弹层、搜索框、输入框等移动端控件，继续使用现有自绘样式比整套换成 Vant 视觉更少改动；路由仍使用自定义 hash 路由 + 页面栈（未使用 Ionic Router），`vue-router` 直接依赖已移除。
- **架构**：
  - `src/App.vue`：`<ion-app>` 根 + 启动/错误态 + 视图切换 + 全局覆盖层；
  - `src/views/`：`ShelfView.vue`、`BookView.vue`、`ReadView.vue`、`NotFoundView.vue`；
  - `src/components/`：`SheetHost.vue`（单例 `IonModal` 承载 9 个面板，按面板配置 breakpoints/initialBreakpoint，`keepContentsMounted` + `handle` + `backdropDismiss`，固定定位并用 `--keyboard-inset` 避让软键盘）、`SheetShell.vue`、`sheets/{Toc,Settings,Annotations,ColorNames,Search,HighlightActions,Note,Bookmarks,Backup}Sheet.vue`、`SelectionBar.vue`、`RelationPopover.vue`、`ToastHost.vue`、`AppIcon.vue`、`BookCard.vue`、`ContinueCard.vue`、`TocGroups.vue`；
  - `src/ionic.js`：按需注册 Ionic 组件的极简 Vue 包装（`IonModal` / `IonSearchbar` / `IonTextarea`）与 `setupIonic`，细节见 §7；
  - `src/core/`：`app-state.js`（响应式应用状态 / 设置 / 关联索引）、`reader.js`（章节加载、正文 computed、滚动锚点与已读进度）、`annotations.js`（划线 / 整组 / 笔记面板 / 撤销恢复）、`selection.js`（系统选区映射、原生菜单回调、底部工具条状态）、`tts.js`（Web Speech / 原生 TTS / 朗读条状态）、`navigation.js`（路由 + 页面栈）、`ui.js`（Toast + sheet 状态）、`highlight-colors.js`、`settings-actions.js`、`bookmarks.js`、`backup.js`、`cache.js`、`search.js`、`relation-popover.js`、`global-events.js`、`boot.js`。
- **Ionic 使用范围**：根节点 `<ion-app>` 保持普通标签（不注册为自定义元素，避免其移动端 `user-select:none` 影响正文选区）；全部 9 个底部面板用 `IonModal`（sheet 模式：拖拽手柄、下滑关闭、遮罩、焦点管理、安全区；面板默认高度：设置 / 搜索 0.9、目录 / 笔记与划线 0.86、备份 0.84、笔记 / 书签 0.74、分类名称 / 划线操作 0.64；打开状态下切到另一面板时沿用当前已展示高度，避免底部留白）；搜索面板使用 `IonSearchbar`（`show-cancel-button="never"`、隐藏 WebKit 原生搜索清除按钮，打开时聚焦）；笔记面板使用 `IonTextarea`。其余按钮、纸感高亮、5 色点、纸页摘录、关联气泡、可点 Toast 保留现有 DOM/CSS 类与交互。
- **样式策略**：`style.css`（基础布局 + DSH 外观）与 `theme-ios.css`（iOS 主题）继续作为全局样式静态加载；Ionic 核心样式单独输出为 `vendor/ionic.css`；只在 `style.css` / `theme-ios.css` 增补 `ion-modal.sheet-modal` 的尺寸、固定定位、`--sheet-bp` 高度与 `ion-searchbar` / `ion-textarea` 适配规则（以 `ion-modal.sheet-modal` 限定面板内布局；旧 `.sheet` 外壳规则已在 §6 清理）；`host/dsh-base.css` 仅追加 `html[data-dsh-embed]` 限定的 IonModal 变量覆盖。Ionic modal 的 `--border-radius` 必须写单值（如 `22px`，不要写四值简写 `22px 22px 0 0`）：Ionic 的 sheet 圆角通过 `border-start-start-radius: var(--border-radius)` 单角逻辑属性应用，四值在 Chromium 中会被当作非法值丢弃导致顶部直角；单值由 Ionic 自动只圆上方两角。
- **迁移中做的小修正**：窄屏（≤430px）隐藏书架顶栏「随身书房」副标题并给 `.shelf-head.shell` 加左右安全内边距，消除 390 宽横向溢出；正文仍走文档流滚动（未放进 `ion-content`），选区偏移 / 高亮 / TTS 滚动 / `viewAnchor` 逻辑保持原实现。
- **保留的原生 / 命令式部分**：正文选区与高亮片段渲染（`v-html` + `lib/chapter-render.js` 纯函数）、关联气泡精确贴靠与滑动、可点 Toast 撤销、底部选区工具条手势宽限期、TTS 当前段高亮与滚动跟随、本地存储与备份合并逻辑（`lib/state.js` 不变）。
- **验证**：见下方「当前状态与下一步」与工作区 `.notes/ios-device/README.md` 的 `2026.12.22g` 记录。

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
- Playwright WebKit `e2e/test_page_stack.py` 28 项通过：书架 → 书页 → 正文 → 点「下一回」后系统返回直接回书页、再返回回书架、书架再返回不回文章；正文「返回目录」/ 书页「返回书架」按钮；书架继续阅读直达正文 / 深链进入时返回目录替换为书页再返回书架；切换版本 / 目录跳章 / 键盘翻章同层替换；正文内笔记列表跳段后系统返回回书页。
- 回归：划线相关 Playwright 79 + 22 + 21 项与 `precommit.sh` 全部通过；已构建、安装并启动到 iPad（`2026.12.22f`）。

## 5. 当前状态与下一步

- 已完成：划线交互（§1，`2026.12.22e`）、页面栈（§4，`2026.12.22f`）、Vite + Vue 3 + Ionic 9 全量迁移（§2 / §3，`2026.12.22g`，未引入 Vant 4）、工程收尾（§6）、Ionic 按需瘦身（§7）、压缩打包与搜索排序（§8）、公共笔记接入（§9）。
- 测试基线：
  - 单测 `node --test packages/reader-core/test/*.test.mjs`：全部通过（含 `chapter-render.test.mjs` 4 项；未设置 `BOOKS_DIR` 时完整书稿测试跳过 1 项）；
  - `sh scripts/precommit.sh`（构建 + sync-core + 四包契约/服务端/客户端/烟测 + 产物一致）通过；构建产物 `app.js` 约 396 KB / gzip 约 118 KB；
  - Playwright WebKit 回归已收录到 `e2e/`，`npm run e2e` 8 个脚本 252 项全部通过（§6 历史 7 个 225 项；新增 `test_public_notes.py` 27 项，见 §9）；e2e 仅本地运行，不进 GitHub CI（`books-zh` 保持 gitee 单仓库、不镜像、不配拉取令牌，见 §8 收尾）；
  - 宿主：真实 DSH Desktop 0.3.0-rc.4（隔离 profile + 当前四包 + `fixtures/hongloumeng-mini`）运行 `npm run e2e:host` 通过（§8）；
  - 真机：`0.2.0`（含 Ionic 按需瘦身）已用独立仓库 `books-zh` 全量内容构建安装到 iPad Air 5 并启动（见 `.notes/ios-device/README.md`）；2026-12-22 用 WDA/XCUITest 真实触摸脚本回归 21 项中 20 项通过（搜索/软键盘、长按系统选区菜单、划线与删除、朗读起停、旋转、按钮返回），边缘右滑系统返回、锁屏续播与飞行模式离线均已真机手测通过。
- 后续可选：可访问性与交互润色；搜索索引按书拆分与排序（现为 18 MB 单文件全量加载）；继续清理未使用样式 / 资源或评估其他首屏优化。

## 6. 工程收尾：e2e 入仓、旧样式清理与构建警告（2026-12-22）

- **e2e 入仓**：`e2e/` 收录 7 个 Playwright WebKit 脚本与 `run.py` / `run.sh`；`npm run e2e` 自动选空闲端口启动 `server.mjs`，`--content` / `BOOKS_DIR` 指定完整内容目录，`PYTHON` 指定带 Playwright 的解释器；也可用 `READER_E2E_BASE` 直接对已有预览运行单个脚本。断言计数 79 + 22 + 21 + 28 + 52 + 10 + 13 = 225（`test_ionic_extra.py` 在单关联数据下跳过 R4/R5/R6，多关联气泡专项在 `test_native_relation.py`）。用例只读写本地预览与 localStorage，不访问外网、不含敏感数据。
- **手动回归清单**：新增 `docs/manual-regression.md`，列出 DSH Desktop 嵌入与 iPad / iPhone 真机核对项（面板圆角 / 手势、软键盘避让、原生选区菜单、原生 TTS、离线缓存、系统返回）；结果记录在工作区 `.notes/ios-device/README.md`。
- **旧样式与代码清理**：删除 `style.css` / `theme-ios.css` / `host/dsh-base.css` 中旧 `.sheet-root` / `.sheet-backdrop` / `.sheet-grab` 及已被 `ion-modal.sheet-modal` 覆盖的旧 `.sheet` 绝对定位 / 宽屏居中规则，保留仍生效的面板内容排版与 `.sheet--*` 修饰类；打印隐藏规则改指向 `ion-modal.sheet-modal`；移除 `reader.js` 重复的 `scrollAnchor()` 调用与四处未使用导入（`annotations.js`、`navigation.js`、`reader.js`、`BookView.vue`）。清理前后对设置面板在 paper / night × 1180 / 390 的 computed style 对比零差异。
- **构建警告**：`vite.config.js` 先输出到 `.vite-out/`（已忽略），再在 `closeBundle` 把 `app.js` 与 `vendor/ionic.css` 拷贝到固定位置并清理临时目录（watch 模式保留）；`inlineDynamicImports` 改为 `codeSplitting: false`。构建无警告，两次构建哈希一致，当时产物为 `app.js`（约 1.31 MB / gzip 约 295 KB）与 `vendor/ionic.css`（约 11 KB）；§7 按需注册后 `app.js` 进一步降至约 396 KB / gzip 约 118 KB。
- **Service Worker 预缓存清单保持不变**：`content.test.mjs` 与 `theme-host.test.mjs` 明确要求全部 `lib/*` 与 host 文件在列，`host-dsh-server` 也直接托管 `lib/host-bridge.js`，因此不删减 `SHELL_URLS`。

## 7. Ionic 按需瘦身（2026-12-22）

- **背景**：`@ionic/vue` 9.1.1 的入口 `dist/index.js` 在模块顶层静态引入全部 Ionic 组件的 `defineCustomElement`，Vite 打包时未使用组件无法被 tree-shake；`app.js` 为 1.31 MB / gzip 约 295 KB（244 个模块），其中大部分是未用到的按钮、列表、弹层等组件及其样式。
- **方案**：
  - 依赖从 `@ionic/vue` / `ionicons` / `vue-router` 改为直接依赖 `@ionic/core` 9.1.1（`ionicons` 仅保留为 `@ionic/core` 的传递依赖），重新生成 `package-lock.json`；
  - 新增 `src/ionic.js`：`setupIonic({ mode: 'ios' })` 等价于原 `IonicVue.install`（`html` 加 `ion-ce`、调用 `@ionic/core/components` 的 `initialize`）；从 `@ionic/core/components/ion-modal.js` / `ion-searchbar.js` / `ion-textarea.js` 引入 `defineCustomElement`，用精简自 `@ionic/vue` 9.1.1（MIT）的 `defineContainer` / `defineOverlayContainer` 包装逻辑只注册 `IonModal`、`IonSearchbar`、`IonTextarea`，`props` / 事件 / `v-model` / overlay 事件转发与原包装一致；
  - `main.js` 调用 `setupIonic`，`App.vue` 根节点保持普通标签 `<ion-app>`（不导入 `IonApp`：`ion-app` 自定义元素的 `html.plt-mobile ion-app { user-select:none }` 会导致 WebKit 下 `Selection.toString()` 为空、底部选区工具条不出现；保持普通标签后文档流布局不变），`SheetHost` / `SearchSheet` / `NoteSheet` 改从本地 `ionic.js` 导入。
- **效果**：`app.js` 从 1.31 MB（gzip 约 295 KB，244 模块）降至约 396 KB（gzip 约 118 KB，100 模块），体积约 -70% / gzip 约 -60%；`vendor/ionic.css` 不变（10.82 KB / gzip 2.48 KB）。
- **验证**：`npm ci` 按新 lockfile 全新安装成功；`precommit.sh` 全部通过（四包测试 + 构建产物一致 + 烟测）；`npm run e2e` 7 个脚本 225 项全部通过；设置 / 搜索面板在 paper / night × 1180 / 390 的 computed style 与全量版零差异；书架 / 阅读页 / 设置（1180、390）与搜索（390）7 组截图逐字节一致；两次构建哈希一致。
- **维护约定**：后续需要新的 Ionic 组件（如 `IonToast` / `IonPopover`）时，在 `src/ionic.js` 中按同样方式引入其 `defineCustomElement` 与 `props` / `emits` / model 配置并加入 `defineContainer` / `defineOverlayContainer`，不要重新引入 `@ionic/vue` 全量入口；新组件的样式会随其 `defineCustomElement` 进入 bundle。更改 `ionic.js` 后必须跑全量 `npm run e2e`（尤其是移动端选区与面板手势）。

## 8. 收尾跟进：e2e CI、版本/文档同步与宿主 E2E（2026-12-22）

- **e2e 进 CI**：新增 `.github/workflows/e2e.yml`（push main/master / PR / 手动触发，`ubuntu-24.04`，15 分钟超时）与 `e2e/requirements.txt`（`playwright==1.51.0`）：安装 workspace 依赖与 WebKit（`--with-deps`），从头检出公开内容仓库 `https://gitee.com/wenxpro/books-zh.git` 固定提交 `c28f1a5caaf65180a6c992024bf2b77f70ee400f`（`BOOKS_ZH_COMMIT`，带重试）作为 `BOOKS_DIR`，再执行 `npm run e2e`。e2e README / README / 本文档同步说明；本地 `npm run e2e` 7 个脚本 225 项通过。后续核对发现该 workflow 两次都在检出 `books-zh` 一步失败（gitee 拒绝 GitHub runner 匿名拉取，401），且决定内容不进 CI（不镜像、不配令牌），workflow 已撤下，见文末收尾条目。
- **移动端版本对齐与发布边界**：`apps/mobile/package.json`、`package-lock.json`、iOS `MARKETING_VERSION`、Android `versionName` 统一为 `0.2.0`；`scripts/validate-packages.mjs` 增加四项一致性校验（`precommit.sh`、`verify.yml`、`release.yml` 均会执行）。README 与 `apps/mobile/README.md` 明确 `.github/workflows/release.yml` 只打包/发布四个 npm 包，移动端原生 App 仍需发版后本地 `build:web` + `cap sync` + 平台签名构建。
- **文档漂移修正**：清理 README / 本文档中与实际测试数不符的固定计数（73 tests / 72 pass / 1 skip）；`apps/mobile/README.md` 选区工具条改为「5 个色点 + 复制 / 写笔记」；`packages/reader-core/index.html` meta description 更新为当前阅读器定位；`docs/host-seams.md` 的 0.1.x 29 项单测与 `embed/` 拼装描述标注为历史记录。
- **宿主 E2E 更新与实跑**：Vue 3 + Ionic 迁移后 `scripts/e2e-host.mjs` 仍用旧 `#sheet-root` DOM，已同步为 `.sheet--search/.sheet--settings/.sheet--note/.sheet--hl-actions` 与 `ion-modal.show-modal`、`IonSearchbar` / `IonTextarea` 的 `ionInput` 事件、当前 `.rel-slide.is-active` 结构，并忽略 DSH inspector 的 `127.0.0.1:9231/ingest` 日志噪声。用隔离 `DSH_HOME`（复制 desktop profile、替换为当前四包 tarball、`booksDir` 指向夹具）启动 Desktop DSH 0.3.0-rc.4 后，`node scripts/e2e-host.mjs` 全部检查通过（主题桥与书架、全文搜索、目录切换入口、卷首阅读页、划线/笔记、关联气泡、导读节选、设置抽屉、PWA 隐藏、宿主 dark 主题联动、postMessage 刷新），并恢复宿主主题与阅读器状态。
- **真机回归记录**：`0.2.0` 已用独立仓库 `books-zh`（22 本）构建安装到 iPad Air 5（databaseSequenceNumber 2240）；除 `devicectl` 无触摸注入外，另用 WDA/XCUITest 真实触摸脚本完成 21 项手点检查中 20 项（见 `docs/manual-regression.md` 的脚本验证状态）。未关闭：竖屏软键盘避让、跨段选区整组操作、白话模式禁用划线（均低频路径）。边缘右滑系统返回、锁屏续播与飞行模式离线已真机手测通过（脚本合成拖拽未触发系手势合成问题，代码已开 `allowsBackForwardNavigationGestures`，以真手指为准）。记录写入工作区 `.notes/ios-device/README.md`。
- **Review 与文档审计跟进（2026-12-22）**：对 `e3b5782` / `2d073df` 做代码审查与文档漂移审计，结论为有条件通过（无已证实的必须修代码缺陷；条件为 GitHub e2e 首次运行结果核对、边缘右滑真机复核、锁屏/离线手测——三项已分别由「撤下 e2e CI」与「真机手测通过」关闭）。审计修正：本文档与 §8 的真机状态、搜索索引范围口径（仅版本章节正文，卷首序文等非章节文件不可搜，完整书库如此；夹具的卷首本身是章节故可搜）、`manual-regression.md` 的脚本验证状态标注、移动端验证记录补记。
- **e2e CI 撤下与边缘返回确认（2026-12-22）**：核对 GitHub 两次 e2e 运行均为 failure，日志显示检出 `books-zh` 时 gitee 返回 401（`could not read Username for 'https://gitee.com'`，拒绝 GitHub runner 匿名拉取；本地网络可匿名拉取）。决定：`books-zh` 保持 gitee 单仓库，不做 GitHub 镜像、不配拉取令牌、内容不进 CI；删除 `.github/workflows/e2e.yml`，e2e 改为本地按需运行（`requirements.txt` 保留作版本参考），README / e2e README 同步。边缘右滑系统返回已真机手测通过，脚本合成拖拽未触发为测试方法局限，不改代码。
- **搜索/关联压缩打包（2026-12-23）**：索引与关联的体积大头在段落原文文本（`search-index.json` 18 MB、`relations.json` 4.3 MB，gzip 后约 8.4 / 1.3 MB）。改动：`build-data` 同产 `.json.gz` 旁路；新增 `lib/fetch-gz.js`（优先 `.gz` 解压、失败回退原 JSON，搜索与关联共用）；宿主契约白名单与预览服务器放行 `.gz`；移动端 `build-web` 只把压缩版打进 `www`（58 MB → 45 MB），代价是包内搜索/关联解压依赖 `DecompressionStream`（iOS 17+ 与现代 Android WebView，低版本仅搜索/关联不可用、阅读不受影响）。查询语义不变（多词 AND 子串、书序返回），结果排序留待后续按命中词频优化。验证：新增 `fetch-gz` 单测 4 项、`precommit.sh` 全过、全量 e2e 225 项在带 `.gz` 的内容副本上通过（多关联拦截测试同步适配 `.gz` 路由）、移动端 `www` 在 WebKit 中实测搜索返回 17 条；iPad 重装回归见工作区记录。
- **搜索相关性排序（2026-12-23）**：`lib/search.js` 的 `searchContent()` 改为全量扫描后按 BM25 式分数（词频饱和 × 稀有度 × 篇幅归一，文档频率查询时统计）降序返回，同分保序，之后再套每章上限与总数上限；多词 AND 子串语义与索引格式不变。真实索引上「通灵宝玉」首位由第一回序文变为第八回（密集提及段）、「林黛玉」首位为第三十回相关段；新增排序单测，全量 e2e 与 iPad 冒烟见工作区记录。下次发版建议随本项升 `0.3.1`。

## 9. 公共笔记接入：books-notes 发布包、正文公共层、广场与抄入（2026-12-23）

- **数据来源**：独立公共仓 [`books-notes`](https://github.com/wenxpro/books-notes)（所有人可投稿、维护者精选审核，schema v1）构建好的 `packs/`（`manifest.json` + 每书全量包 / 精选包 `.json.gz`）。阅读器不访问远程 GitHub；`build-data --notes <books-notes 目录>` 把清单与分包复制到内容目录 `data/public-notes/`，随内容目录一起由本地预览 / DSH 白名单 / 移动端 `build-web` 分发，离线可用。
- **契约与服务端**：`host-contract` 新增 `publicNotesDirForManifest`、`publicNotesAllowPaths`（只放行清单与声明的简单文件名，拒绝路径穿越），`buildContentAllowList` 接受额外放行项；预览服务器与 DSH 服务端每次按 `data/public-notes/manifest.json` 的内容与 mtime 重建白名单并同步缓存失效。
- **设置与加载**：`settings.publicNotes` 三档 `off / curated / all`（默认 `off`，随本地设置持久化）。`lib/fetch-gz.js` 增加 `fetchGzJson`（直接解压 `.gz`，无 `DecompressionStream` 时明确报错）；`src/core/public-notes.js` 按 `bookId@scope` 缓存清单与分包，正文进入阅读页或切换范围时按当前范围加载。
- **正文公共层**：`chapter-render.js` 在既有优先级（跨书关联 `xref` > 我的 `user-hl`）之后叠加 `public-hl`：透明底 + 虚线 + 末段 `data-by` 署名角标（`::after`，不进入选中文本），同锚点多条合并为一条并显示 `名字 +N`，本地我的划线优先覆盖。点公共划线打开「公共笔记」面板（`sheet--public-note`），列署名 / 摘录 / 笔记 / 剧透折叠 / 抄入。
- **抄入我的笔记**：本地动作，生成同锚点的普通本地划线（`note` 末尾固定追加 `— 署名（公共笔记）`，颜色沿用），已有本地划线时不覆盖；抄入书签写成本地书签。不回传、不计数。
- **广场**：「笔记与划线」面板新增「我的 / 广场」tab（原有「我的」行为与文案不变）；广场默认「精选」，可切「全部投稿」，支持按书 / 贡献者 / 颜色 / 关键词筛选，卡片展示摘录 + 笔记 + 署名 + 位置，点击跳回正文对应段落；卡片上可直接抄入笔记或书签。工具条统一控件语言：分段范围 + 带搜索图标的输入框 + 两个自定义下拉（`appearance:none` + 内置 chevron，两行布局，390/320 自动换行不溢出）；卡片与「抄入」按钮收进同一张 14px 圆角卡片容器，iOS 主题/夜间使用 `--ios-card-bg` 与 `--ios-fill` 令牌。
- **测试与验证**：`test/public-notes.test.mjs`（归一化 / 分组 / 署名角标 / 抄入出处 / 广场筛选）、`chapter-render.test.mjs` 公共层渲染与优先级、`fetch-gz.test.mjs` 直接解压、契约与两个服务端白名单 / 404 测试；`e2e/test_public_notes.py` 27 项（路由注入公共包并屏蔽该上下文 SW；含广场工具条/卡片样式与 390 夜间布局断言）；`scripts/e2e-host.mjs` 增加嵌入宿主下的公共层 + 面板 + 抄入检查。不做社交后端（点赞 / 评论 / 关注 / 时间线）；app 内不做自动拉取远程更新，更新公共笔记需重新运行 `build-data --notes` 构建。
