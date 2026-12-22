# reader-core 端到端回归（Playwright WebKit）

阅读器界面（Vite + Vue 3 + Ionic 9 按需组件）的浏览器端回归，全部通过真实渲染 DOM 与 localStorage 状态断言；不包含任何账号、密钥或外部服务数据。

## 前置

```sh
# Python 3 + Playwright（WebKit，版本见 requirements.txt）
pip install -r e2e/requirements.txt
python3 -m playwright install webkit

# 完整内容目录（这些用例会访问红楼梦 / 金瓶梅 / 君主论 / 变形记等书）
# 默认读取同级的 ../books-zh，也可以用环境变量 BOOKS_DIR 或 --content 指定
export BOOKS_DIR=/path/to/books-zh
```

## 运行

```sh
# 仓库根目录（需要已安装 workspace 依赖：npm ci）
npm run e2e
# 默认 python3 没装 playwright 时，用 PYTHON 指定带 playwright 的解释器
PYTHON=/path/to/python3 npm run e2e
# 也可以直接调用，指定内容目录、只跑一个脚本、传参
python3 e2e/run.py --content ../books-zh
python3 e2e/run.py --only test_page_stack.py
npm run e2e -- --only test_page_stack.py
```

`run.py` 会在空闲端口启动 `packages/reader-core/server.mjs`，设置 `READER_E2E_BASE` 后依次运行全部脚本，结束后关闭服务；如果本机已有 8790 预览服务也可以用 `READER_E2E_BASE` 指定脚本直接运行单个脚本。

## 覆盖

| 脚本 | 项数 | 覆盖 |
| --- | --- | --- |
| `test_redesign.py` | 79 | Web 选区工具条、5 色划线、笔记面板、撤销 / 重复区间、跨段整组、白话禁用、320 布局；原生 SelectionMenu 模拟与回退 |
| `test_annotations_list.py` | 22 | 当前书「笔记与划线」列表、颜色筛选与计数、跨段合并、空态、跳段、390 布局 |
| `test_names_global.py` | 21 | 书架全局列表、跨书筛选计数、书名元信息、卡片跳转；分类名称编辑 / 回退 / 持久化 / 恢复默认与色点提示同步 |
| `test_page_stack.py` | 28 | 页面栈：下钻 / 同层替换 / 父级返回，返回书架后不再退回文章；刷新、深链、搜索 / 目录 / 列表跳转 |
| `test_ionic_extra.py` | 52 | 设置页与主题 / 字号 / 行距 / 语速 / 正文版本、书签、键盘翻章、书页版本切换 / 缓存整本、搜索、关联气泡、备份 v1/v2 导入、390 移动端布局 |
| `test_tts.py` | 10 | 假 SpeechSynthesis：朗读条、语速菜单、暂停继续、上下段、停止、读完自动连播下一章并续播 |
| `test_native_relation.py` | 13 | 多关联气泡分页 / 键盘 / 遮罩；原生 TTS 桩：队列提交、状态驱动朗读条、跨章自动跟页 |

合计 225 项断言（`test_ionic_extra.py` 在单关联数据下会跳过 R4/R5/R6，多关联场景由 `test_native_relation.py` 覆盖）。

## CI

`.github/workflows/e2e.yml` 在 push main/master / PR / 手动触发时运行全量回归（首次运行结果待核对，本地通过不能替代 CI 结果）：安装 `e2e/requirements.txt` 的 Playwright 与 WebKit（`--with-deps`），检出固定提交（`BOOKS_ZH_COMMIT`）的公开内容仓库 `https://gitee.com/wenxpro/books-zh.git` 作为 `BOOKS_DIR`，再执行 `npm run e2e`。书库或测试更新后，请同步更新 `BOOKS_ZH_COMMIT` 并在本地重跑全量回归。

## 说明

- 全部用例只读写 `http://127.0.0.1:<port>/reader/` 下的静态预览与浏览器 localStorage，不访问外网。
- 测试需要完整内容目录里的 `hongloumeng`、`bianxingji`、`bianxingji-daodu`、`jinpingmei`、`junzhulun` 等书；`fixtures/hongloumeng-mini` 只有一本，不足以跑全部用例。
- 真实 DSH Desktop 嵌入场景仍需在带 DSH Desktop 的环境运行 `npm run e2e:host`；真机手势、软键盘与长按选区菜单见 `.notes/ios-device/README.md` 的人工回归清单。
