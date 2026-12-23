# 更新日志

版本号规则：四包（reader-core、host-contract、dsh-books-reader、dsh-books-reader-client）统一版本，移动端同步对齐，由 `validate-packages.mjs` 校验；推送 `vX.Y.Z` 标签触发 `release.yml` 构建并发布四个 tarball 到 GitHub Release（配置 `NPM_TOKEN` 时同时发布 npm）。

## 0.4.0 — 2026-12-23

### 新功能

- 公共笔记（[books-notes](https://github.com/wenxpro/books-notes)）接入：设置新增「公共笔记」三档（关闭 / 精选 / 全部，默认关闭）；正文以虚线公共层叠加他人划线与署名角标（本地划线优先、同锚点合并、剧透折叠），点开可看摘录与笔记并「抄入我的笔记」（保留出处行，已有本地划线不覆盖）；「笔记与划线」面板新增「广场」tab，按书 / 贡献者 / 颜色 / 关键词浏览精选或全部投稿并跳回正文，可抄入笔记或书签。纯本地只读消费，不做点赞 / 评论 / 关注等社交后端。
- 构建 `build-data --notes <books-notes 目录>` 把公共笔记发布包（`packs/manifest.json` 与声明的按书 `.json.gz`）复制进内容目录 `data/public-notes/`；预览服务器 / DSH 服务端白名单放行并随清单更新（拒绝路径穿越与未声明文件），移动端 `build-web` 一并打进 `www/data/public-notes/`；未收录公共笔记时功能不可用、其余不受影响。

### 改进

- 广场界面样式统一：工具条改为「分段范围 + 搜索图标输入框 + 两个自定义下拉」两行布局（`appearance:none` + 自绘 chevron，与设置页/搜索面板同款圆角与背景，390/320 自动换行不溢出）；卡片与「抄入」按钮收进同一卡片容器；公共笔记面板、设置三档行、tab 与分段控件在浅色/夜间与 iOS 主题下使用同一套令牌；新增样式与 390 夜间布局 e2e 回归断言（总回归 8 脚本 252 项）。

## 0.3.1 — 2026-12-23

- 搜索结果按相关性排序：多词 AND 子串匹配不变，段落按词频（饱和）× 词稀有度 × 篇幅归一打分，同分保持原序；替代原先按书/章节顺序返回。

## 0.3.0 — 2026-12-23

自 `v0.2.0`（2026-12-18 monorepo 初版）以来的功能集大成版本。

### 新功能

- 阅读器界面全量迁移到 Vite 8 + Vue 3 + Ionic 9（书架 / 书页 / 阅读 / 9 个底部面板），保留纸感高亮与页面栈语义。
- 划线 / 笔记重构为原生选区菜单：iPad 系统菜单增加「划线 / 写笔记」（保留拷贝 / 查询 / 翻译 / 分享），失败时回退底部 5 色工具条；点已有高亮弹操作面板换色 / 写笔记 / 复制 / 删除，删除可撤销。
- 5 色纸感高亮分类：按颜色筛选笔记与划线、跨段整组合并、颜色分类可自定义命名，书架顶栏可看全部书籍的划线列表。
- 搜索索引与关联改为 `.json.gz` 压缩打包（`build-data` 同产旁路，`lib/fetch-gz.js` 优先解压、失败回退原 JSON）；移动端 `www` 只带压缩版，体积 58 MB → 45 MB。
- Playwright WebKit 端到端回归入仓（7 个脚本 225 项断言），本地一键运行。

### 改进

- Ionic 改为按需注册（`@ionic/core` 精简包装，只注册 Modal / Searchbar / Textarea）：`app.js` 约 1.31 MB → 396 KB（gzip 约 118 KB）。
- 移动端版本与四包对齐 `0.3.0` 并纳入 `validate-packages.mjs` 一致性校验（package / lock / iOS `MARKETING_VERSION` / Android `versionName`）。
- 宿主 E2E 脚本适配 Vue 3 + Ionic DOM，并在真实 Desktop DSH 0.3.0-rc.4 隔离实例上 11 项全部通过。

### 修复

- 页面栈按语义层级回退：正文翻章后系统返回直达书页，不再逐章倒退回文章。
- iOS 26+ 选区菜单改走 `UIMenuBuilder` 入口，修复新系统上原生菜单方法找不到的问题。
- DSH 服务端补齐 `.json.gz` 数据文件映射，压缩路径在宿主内可直达（此前回退原 JSON）。

### 兼容与注意

- 移动端包内搜索 / 关联只有压缩版，解压依赖 WebKit `DecompressionStream`（iOS 17+、现代 Android WebView）；低版本系统上搜索与关联气泡不可用，阅读本身不受影响。
- 全文搜索范围仅各版本章节正文；`000-` 卷首序文、`links` 文档不在索引内。
- e2e 不在 GitHub CI 运行（内容目录 `books-zh` 保持 gitee 单仓库、不镜像），发布前请本地用完整内容目录重跑全量回归；GitHub CI 只跑 `verify.yml`。
- DSH 安装需用本版服务端 + 客户端两个 tarball 覆盖旧版并重启 DSH 生效；内容目录重新运行 `build-data` 后会多出 `.gz` 旁路文件，不生成时阅读器自动回退原 JSON。

## 0.2.0 — 2026-12-18

- books-reader monorepo 初版：阅读器内核（reader-core）、宿主契约（host-contract）、DSH 服务端/客户端插件与 Capacitor 移动端壳统一版本发布。
