# 红楼序章 + 一小段解读（验证夹具）

`books-reader` monorepo 的真实宿主/嵌入验证夹具，不引入全部书稿：

| 内容 | 文件 | 说明 |
|---|---|---|
| 红楼梦 · 卷首 | `红楼梦/脂评汇本/001-卷首.md` | 戚蓼生序 + 甲戌本凡例，来自 `books-zh/红楼梦/脂评汇本/000-卷首.md`（文件名改为 `001-` 以走阅读器路由，H1 仍为「卷首」） |
| 红楼梦导读 · 精读一（节选） | `红楼梦导读/正文/001-第一回精读一.md` | 仅保留 `books-zh` 同篇开头两段 |
| 关联 | `links/hongloumeng-mini.jsonl` | 两条从卷首指向导读节选第 1 段的跨书关联 |

内容清单与关联由 `node packages/reader-core/tools/build-data.mjs --root fixtures/hongloumeng-mini` 生成到 `data/`。
后续更新夹具后重新运行该命令即可；`books-reader` 服务端把本目录当作外置书库目录（`booksDir`）。
