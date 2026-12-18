# 红楼序章 + 一小段解读（示例内容 / 验证夹具）

`books-reader` 的最小内容目录示例与真实宿主/嵌入验证夹具，不包含完整书稿。书稿格式规范见 [`docs/content-authoring.md`](../../docs/content-authoring.md)。

| 内容 | 文件 | 说明 |
|---|---|---|
| 红楼梦 · 卷首 | `红楼梦/脂评汇本/001-卷首.md` | 戚蓼生序 + 甲戌本凡例（公版原文）。文件名编号为 `001-` 以走章节路由，H1 仍是「卷首」 |
| 红楼梦导读 · 精读一（节选） | `红楼梦导读/正文/001-第一回精读一.md` | 仅保留第一回精读一的开头两段，作为解读类书示例 |
| 关联 | `links/hongloumeng-mini.jsonl` | 两条从卷首指向导读节选第 1 段的跨书关联 |

内容清单与关联由 `node packages/reader-core/tools/build-data.mjs --root fixtures/hongloumeng-mini` 生成到 `data/`；修改书稿或 `links/` 后重新运行即可。`books-reader` 服务端把本目录当作一个外部内容目录（`booksDir`），其他内容目录按同一结构组织，无需修改阅读器代码。
