# 宿主接缝登记（dsh@0.2.2-rc.5）

> **0.2.0 monorepo 说明**：本文件保留 DSH 宿主接缝与 0.1.x 实测记录。0.2.0 起阅读器内置在 `packages/reader-core`，`index.html` 直接按 `host/dsh-base.css → theme-ios.css → host/dsh-final.css` 加载，不再由服务端注入主题桥或拼装 `dsh-theme.css`；本表登记的宿主接缝（`webServer.register`、`commands`、slots、`configForms`、`uiWorkspace.pickDirectory`、`--dsw-*` 令牌等）仍然适用。下表「用途 / 契约要点」与下方「已实测」中涉及的 `embed/` 虚拟提供、服务端拼装 `dsh-theme.css` 等实现细节均属 0.1.x 期记录，仅作宿主接缝锚点参考；0.2.0 当前实现与验证口径见 [host-contract.md](host-contract.md)、[reader-next.md](reader-next.md) 与 [README](../README.md)。

> 核对日期：2026-12-18，安装版 `~/.dsh/profiles/node_modules/@deepseek-ai/*`（0.2.2-rc.5）；客户端配置表单 / 目录选择器相关接缝在桌面端 0.3.0-rc.3 的 `app.asar` 中复核并实测。2026-12-22 在 Desktop DSH 0.3.0-rc.4（隔离 profile + 当前四包 + 夹具）复验宿主 E2E 11 项全部通过（见 reader-next.md §8），接缝结论在该版本仍成立；真实 desktop profile 的插件更新与重启后复验待办。
> 宿主仍处于 rc 迭代，升级 DSH 前按本表逐项复核。

## 服务端

| 接缝 | 用途 | 契约要点 | 锚点 |
|---|---|---|---|
| `export const name / inject / Config / apply` | 插件入口 | `Config` 必须是 Schemastery schema；`inject = ['webServer', 'commands']` | 模板/`dsh-web-app` 同款 |
| `Config.booksDir` `.volatile()` | 外部书库目录（不再内置 `web/` 快照） | volatile 字段才能出现在 DSH 配置表单并可在不重挂插件的情况下实时更新；服务端在每次请求/命令/状态查询时重新 `unwrap` 读取 `.get()` | `@deepseek-ai/schemastery`（`.volatile()`）、`@deepseek-ai/dsh-settings`（`volatileForm` / `plainConfig`） |
| `ctx.webServer.register(route)` | 注册同源 HTTP 路由 | `{ kind: 'prefix', path: '/books-reader', resource(request: Request): Promise<Response> }`；返回 disposer；`/books-reader/__dsh/status` 返回 `{configured,valid,booksDir,reason,theme,runtime}`（`?path=` 校验候选目录）；`/books-reader/reader/dsh-embed.js` 由插件 `embed/` 虚拟提供，`dsh-theme.css` 按 `dsh-base.css → 外部 reader/theme-ios.css（兼容 data-ios-theme 时）或内置 embed/theme-ios.css → dsh-final.css` 实时拼装；返回外部 `reader/index.html` 时在响应中注入这两个引用并移除独立的 `theme-ios.css` 链接（不写外部文件）；静态资源带 `ETag` / `Last-Modified` 并支持条件请求 304 | `@deepseek-ai/dsh-host-webserver/lib/types/index.d.ts`（`WebRoute` / `WebResourceRoute`） |
| `ctx.commands.register(def)` | 斜杠命令 `/books` | `{ name, description, handler(invocation) }` → `{ kind: 'success'|'error', text }`；`invocation.rawInput` 为命令后原文；支持 `--json`、`path`、`set <目录>`（仅本次运行临时覆盖，配置变化自动清除）、`reset`、`refresh`；未配置/无效书库返回错误说明 | `@deepseek-ai/dsh-commands` |
| `ctx.effect(fn, label)` | 生命周期清理 | 回调返回 disposer；路由与命令 disposer 均通过它绑定 | cordis |
| Desktop 下的同源访问 | `dsh-app://app/<path>` 由主进程 `forwardWebRequest` 转发到 Host 的 webServer | 客户端使用相对路径 `/books-reader/...` 在 Web 与 Desktop 都落到同一路由 | `lib/main.js` 的 `protocol.handle("dsh-app")`（app.asar 0.2.2-rc.5） |
| `cordis.patch.yml` | bundle patch | 一次 `insert` 同时插入 `@wenxpro/dsh-books-reader`（带 config）与 `@wenxpro/dsh-books-reader-client` | 模板同款 |

## 客户端

| 接缝 | 用途 | 契约要点 | 锚点 |
|---|---|---|---|
| `window.__ModuleLoader__.load({ id, factory })` | lazy-CJS bundle | `id` 等于客户端包名；`exports.apply` / `exports.inject = ['slots', 'locale']` | `dsh-client-modules` |
| `ctx.slots.inject('sidebar.panellist', ...)` | 左侧栏入口 | 注册 `{ name: 'sidebar.panellist', id: 'books-reader', order: 36, label: () => t('nav'), locale: NS }`；组件收到 `{ size, active }` | `dsh-client-ui-sidebar/lib/types/client/contract/slots.d.ts`（`SidebarPanelIconOwnerProps`） |
| `ctx.slots.inject('main', ...)` | 主区 keyed 面板 | `{ name: 'main', key: 'books-reader' }`，与侧栏项 `id` 相同；被 `renderSlot('main', {}, { entryKey })` 选中时挂载 | `dsh-client-ui-layout/lib/client.js`、`dsh-client-ui-conversation/lib/client.js`（key `conversation`） |
| `ctx.slots.inject('shell.overlay', ...)` | 常驻浮层 | list 槽位：`{ name: 'shell.overlay', id: 'books-reader.viewport' }`；位于所有列之上（框架层），隐藏时不卸载组件；注入 `{ viewport, source }`（外部书库状态 store）；不可用时在视口内显示目录选择引导 | `dsh-client-ui-layout/lib/types/client/index.d.ts` |
| `ctx.slots.inject('plugins.row.config', ...)` | DSH 插件配置页中的书库目录设置 | keyed 槽位 key `@wenxpro/dsh-books-reader#books-reader`（`rowConfigKey(bundle, rowId)`）；组件接收标准 `form` props，可共享 store 渲染目录选择/输入 | `dsh-client-ui-plugin-manager/src/client/config-ledger.ts`、`slot-contract.ts`（`PluginConfigViewProps`） |
| `ctx.inject(['configForms'], ...)` → `configForms.get('books-reader').set('booksDir', path)` | 将选中的外部目录持久化为 DSH 插件配置 | 配置表单按 profile 条目 id（`books-reader`）寻址；`Config.booksDir` 声明 `.volatile()` 后支持热更新；写入经 settings 服务校验并持久化到 profile patch；面板同时把成功使用的目录记入 `localStorage` 的 `dsh-books-reader:recent-dirs`（最多 5 个） | `@deepseek-ai/dsh-client-ui-settings/src/client/config-form.ts`（`ConfigForms` / `ConfigForm.set`） |
| `ctx.inject(['uiWorkspace'], ...)` → `uiWorkspace.pickDirectory()` | 打开宿主目录选择器 | 返回 `Promise<string \| null>`（取消为 null）；桌面端走宿主原生目录选择器；不可用时引导面板保留手动输入路径 | `@deepseek-ai/dsh-client-ui-workspace/src/client/navigation.ts`（`UiWorkspace.pickDirectory`） |
| `usePanelInfo(sel)`（GlobalStandardProps） | 判断当前是否选中书房 | 组件标准 props 中的 hook，`usePanelInfo(info => info.activePanelId === 'books-reader')` | `layout/index.d.ts`（`UsePanelInfo`）、`PanelRow` 用法 |
| `ctx.locale.register(ns, { zh, en })` / `bind(ns)` | 双语文案 | 侧栏 `label` 用 `resolveSlotLabel` 解析函数；切换语言时重新求值 | `dsh-client-ui-sidebar`、`dsh-web-frontend`（`function resolveSlotLabel(label) { return typeof label === "function" ? label() : label }`） |
| 主题令牌 `--dsw-*` | iframe 内置阅读器跟随宿主主题 | 从父页面 `body` 的 `getComputedStyle` 读取解析后的令牌（颜色、`--dsw-alias-border-l*`、`--dsw-font-family`、`--dsw-radius-*`、`--dsw-shadow-lv*` 等）复制到 iframe 根元素；`dsh-theme.css` 由 DSH 基础布局（`dsh-base.css`）+ books-zh 单一主题源 `theme-ios.css` + 嵌入专用派生变量（`dsh-final.css`）拼装，iOS 规则使用 `html[data-ios-theme]` 且全部嵌入适配限定 `html[data-dsh-embed]` | `@deepseek-ai/dsh-client-ui-theme/src/styles/design-platform.css`（`body` 与 `body[data-ds-dark-theme]` 两套别名）、`base.css`（字体/圆角）、`gradient-shadow-text.css`（阴影） |
| 主题应用与切换 | 实时感知 Light/Dark/System 与自定义主题 | `ThemePresenter.apply` 在宿主 `body` 上切 `data-ds-dark-theme`、写行内 token / 字体变量；`dsh-embed.js` 用父窗口 `MutationObserver` 监听 `body`/`html` 属性变化后同步复制令牌并更新 `data-dsh-theme` / `data-ios-theme`（回调内直接同步，不依赖会被后台窗口暂停的 `requestAnimationFrame`） | `@deepseek-ai/dsh-client-ui-layout/lib/client.js`（`ThemePresenter`、`ThemeSnapshot`）；DSH 设置 → General → Light/Dark/System |

## 已实测

- **DSH Web 0.2.2-rc.5**（`dsh --profile <test> --no-open`，Playwright/Chromium）：侧栏出现 Books/书房 → 点击打开主区阅读器（书架 → 第一回）→ 切到新会话后 iframe 保留（display:none，hash 不变）→ 再切回书房恢复同一章节；无页面报错。
- **DSH 主题联动（真实宿主设置）**：在 DSH 设置 → General 点击 `Dark` / `Light`，宿主 `body[data-ds-dark-theme]` 与令牌变化后，阅读器 iframe 的 `data-dsh-theme`、底色、卡片色、强调色实时切换（`#fff/#f9fafb/#4176e6` ↔ `#151517/#1b1b1c/#7aaaff`）；书架、书页、阅读页、目录/设置对话框、朗读条、气泡浮层、Toast 均按 DSH 令牌重绘；窄窗口（800px）下回到单列 + 居中对话框无错位。
- **DSH Desktop 0.2.2-rc.5**（`dsh-app://app/`，`--remote-debugging-port=9333` + Playwright）：侧栏出现「书房」→ 点击后 iframe `dsh-app://app/books-reader/reader/index.html` 经 `protocol.handle("dsh-app") → forwardWebRequest` 转发到 Host 路由，主题桥在同源 `dsh-app://` 下同样生效（`data-dsh-embed` 存在、使用 DSH 令牌配色），书架正常加载，无报错。
- **iframe 尺寸**：`main` 占位矩形与 `shell.overlay` 视口矩形一致（实测 `[280, 0, 1160, 900]`）。
- **0.1.2 嵌入外观修正（Desktop DSH 0.2.2-rc.5，Playwright CDP 实测）**：DSH 嵌入时书架隐藏 hero 与 `.site-foot`，直接从品牌栏 → 继续阅读（如有）→ 书架卡片开始；阅读页与对照模式 `.xref` 改为 `1.5px` 蓝色波浪下划线（悬停 `2px` + 淡蓝底），浅色/深色均清晰，点击解读气泡正常。
- **0.1.3 书库外置与目录选择（Desktop DSH 0.3.0-rc.3，Playwright CDP 实测）**：插件包移除 18MB `web/` 快照；「书房」未配置时显示目录引导，通过 `uiWorkspace.pickDirectory()` 选择外部 books-zh 目录（或手动输入路径），经 `configForms` 写入 volatile `booksDir`，服务端不重启即时切换并重载 iframe；`plugins.row.config` 配置页同样可选择/保存；外部 `reader/index.html` 由服务端响应时动态注入 `embed/` 主题桥（磁盘文件不被改写），书架、阅读页与主题联动正常。
- **0.1.4 嵌入外观统一 iOS 风格（Desktop DSH 0.3.0-rc.3，Playwright CDP 实测）**：`embed/dsh-theme.css` 改为与 books-zh 独立 Web / PWA / 原生 App 相同的 iOS 风格（分组背景与白色卡片、毛玻璃导航、系统蓝、iOS 分组设置列表与音色行内选择），按宿主 Light/Dark 实时切换；嵌入时隐藏主题选择行与 PWA 离线入口，书架、阅读页、设置/目录对话框与气泡正常。
- **0.1.5 主题单一来源/缓存/刷新/目录管理（Desktop DSH 0.3.0-rc.3，`node scripts/e2e-host.mjs` + CDP 实测）**：books-zh 主题拆到 `reader/theme-ios.css`（`html[data-ios-theme]` 契约），插件 `sync:theme` 同步副本并生成兜底；服务端按 `dsh-base → 外部 theme-ios（或内置）→ dsh-final` 拼装 `dsh-theme.css` 并移除页面里重复的 `theme-ios.css` 链接；真实嵌入书架/阅读页/设置抽屉外观与 iOS 设计一致（设置抽屉 7 行、主题行隐藏、音色 `appearance:none` 行内选择、PWA 离线/安装入口 `display:none`），宿主 Light/Dark 切换立即同步 `data-dsh-theme` / `data-ios-theme`；静态资源 `ETag` / `Last-Modified` 条件请求 304；视口右下角「刷新」按钮带版本参数重载并保留当前章节 hash；最近目录列表与 `/books path|set|reset|refresh` 单测覆盖。
- 视觉抽查（Desktop DSH 0.3.0-rc.3 实机 CDP 截图）：浅色书架（白色圆角卡片、图标蓝 `#007aff`、隐藏 hero/页脚）、浅色阅读页（毛玻璃顶栏、原文/白话/对照分段、蓝色波浪 xref）、居中设置抽屉（iOS 分组列表、主题行隐藏、朗读音色行内选择）、深色阅读页（纯黑底 `rgb(0,0,0)`、强调色 `#0a84ff`）均正常，无错位或透明异常。
- 发布包（0.1.x 记录）：`validate-plugin-packages.mjs`、`smoke-clean-install.mjs`（含主题拼装、注入去重、ETag 304、运行时切换检查）、29 项单测（服务端 15 + 客户端 14）全部通过；真实宿主 E2E 脚本 `npm run e2e:host` 通过。
