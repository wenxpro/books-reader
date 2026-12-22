#!/usr/bin/env node
// 把 monorepo 的 reader-core 运行时与外置内容目录的书稿整理成 Capacitor 打包用的静态目录 www/
// 用法：node scripts/build-web.mjs --content <内容目录>
//       BOOKS_DIR=<内容目录> node scripts/build-web.mjs
//
// 阅读器运行时来自同仓库 packages/reader-core；书稿/清单来自 --content 或 BOOKS_DIR
// （支持 data/library.json 与旧布局 reader/data/library.json）。www/ 为构建产物，不提交。
import { cp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CONTENT_MANIFEST_CANDIDATES, CONTENT_MANIFEST_URL, toContentPath, validateLibrary,
} from '../../../packages/host-contract/index.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(HERE, '..');                 // apps/mobile
const REPO = path.resolve(APP, '..', '..');           // books-reader monorepo
const READER = path.join(REPO, 'packages', 'reader-core');
const WWW = path.join(APP, 'www');

function parseContentArg(argv) {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--content') return argv[++i] || '';
    if (argv[i].startsWith('--content=')) return argv[i].slice('--content='.length);
  }
  return '';
}
const contentRaw = parseContentArg(process.argv.slice(2)) || process.env.BOOKS_DIR || ''
if (!contentRaw.trim()) {
  console.error('缺少内容目录：请使用 --content <内容目录> 或设置环境变量 BOOKS_DIR（示例：--content fixtures/hongloumeng-mini）')
  process.exit(2)
}
const CONTENT = path.resolve(contentRaw)

async function exists(p) {
  try { await stat(p); return true; } catch { return false; }
}

async function findManifestPath() {
  for (const candidate of CONTENT_MANIFEST_CANDIDATES) {
    if (await exists(path.join(CONTENT, ...candidate.split('/')))) return candidate;
  }
  throw new Error(`找不到内容清单（${CONTENT_MANIFEST_CANDIDATES.join(' 或 ')}）：${CONTENT}`);
}

const manifestRel = await findManifestPath();
const manifestPath = path.join(CONTENT, ...manifestRel.split('/'));
const relationsRel = path.posix.join(path.posix.dirname(manifestRel), 'relations.json');
const relationsPath = path.join(CONTENT, ...relationsRel.split('/'));
const searchRel = path.posix.join(path.posix.dirname(manifestRel), 'search-index.json');
const searchPath = path.join(CONTENT, ...searchRel.split('/'));
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
const errors = validateLibrary(manifest);
if (errors.length) throw new Error('内容清单无效：' + errors.slice(0, 3).join('；'));

await rm(WWW, { recursive: true, force: true });
await mkdir(WWW, { recursive: true });

// 1) reader-core 运行时文件（不含测试/工具/截图）
const readerFiles = [
  'index.html', 'style.css', 'theme-ios.css', 'app.js', 'sw.js', 'manifest.webmanifest',
  'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png',
];
const readerDirs = ['lib', 'vendor', 'host'];
for (const f of readerFiles) {
  await cp(path.join(READER, f), path.join(WWW, 'reader', f));
}
for (const d of readerDirs) {
  await cp(path.join(READER, d), path.join(WWW, 'reader', d), { recursive: true });
}

// 2) 内容清单/关联：library.json 原样拷贝；relations / search-index 只带 .gz 进包
//    （阅读器优先拉 .gz 解压，见 lib/fetch-gz.js；无 DecompressionStream 的旧系统搜索/关联不可用）
await mkdir(path.join(WWW, 'reader', 'data'), { recursive: true });
await cp(manifestPath, path.join(WWW, 'reader', 'data', CONTENT_MANIFEST_URL.replace(/^data\//, '')));
const relationsText = (await exists(relationsPath))
  ? await readFile(relationsPath, 'utf8')
  : JSON.stringify({ relations: [] }) + '\n';
await writeFile(path.join(WWW, 'reader', 'data', 'relations.json.gz'), gzipSync(relationsText, { level: 9 }));
if (await exists(searchPath)) {
  await writeFile(path.join(WWW, 'reader', 'data', 'search-index.json.gz'), gzipSync(await readFile(searchPath), { level: 9 }));
} else {
  console.warn('警告：内容目录缺少 data/search-index.json（搜索不可用）；请先运行 build-data 重新生成。');
}

// 2b) 公共笔记（可选）：内容目录 data/public-notes/（build-data --notes 生成）整目录带进 www；
//     阅读器从 reader/index.html 以 ../data/public-notes/ 读取。缺失时 App 内公共笔记不可用、其余正常。
const publicNotesDir = path.join(CONTENT, 'data', 'public-notes');
if (await exists(path.join(publicNotesDir, 'manifest.json'))) {
  await cp(publicNotesDir, path.join(WWW, 'data', 'public-notes'), { recursive: true });
} else {
  console.warn('提示：内容目录未收录 data/public-notes/（公共笔记不可用）；用 build-data --notes <books-notes> 生成后重新构建。');
}

// 3) 书稿（原文 + 白话 + 导读正文）与书页链接目标
const copied = new Set();
async function copyContentFile(rel) {
  if (!rel || copied.has(rel)) return;
  copied.add(rel);
  const src = path.join(CONTENT, ...rel.split('/'));
  if (!(await exists(src))) return;
  const dest = path.join(WWW, ...rel.split('/'));
  await mkdir(path.dirname(dest), { recursive: true });
  await cp(src, dest);
}

for (const book of manifest.books) {
  for (const link of book.links || []) {
    const rel = toContentPath(link && link.href);
    if (rel) await copyContentFile(rel);
  }
  for (const ed of book.editions || []) {
    for (const ch of ed.chapters || []) {
      for (const field of ['file', 'plainFile']) {
        const rel = toContentPath(ch[field]);
        if (!rel) {
          if (field === 'file') throw new Error('非法章节路径：' + ch.file);
          continue;
        }
        await copyContentFile(rel);
      }
    }
  }
}

// 书目录 README（书稿说明/白话说明）一并带入，方便阅读器里的说明链接
for (const f of ['README.md', ...[...new Set(manifest.books.map((b) => String(b.links?.[0]?.href || '')))].filter(Boolean)
  .map((href) => toContentPath(href)).filter(Boolean)]) {
  await copyContentFile(f);
}
for (const book of manifest.books) {
  for (const ed of book.editions || []) {
    const first = (ed.chapters || [])[0];
    const rel = first ? toContentPath(first.file) : null;
    if (!rel) continue;
    const root = rel.split('/')[0];
    for (const name of ['README.md', '白话/README.md']) await copyContentFile(`${root}/${name}`);
  }
}

// 入口页：跳到 reader/index.html，保留 hash 路由
await writeFile(path.join(WWW, 'index.html'), `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>书房</title>
<style>html,body{margin:0;height:100%;background:#f2f2f7}</style>
</head>
<body>
<script>
  location.replace('./reader/index.html' + location.hash);
</script>
</body>
</html>
`, 'utf8');

console.log('webDir prepared:', path.relative(REPO, WWW),
  '| content:', CONTENT, `(${manifestRel})`,
  '| books:', manifest.books.map((b) => b.title + '(' + b.editions.map((e) => e.chapterCount).join('/') + ')').join(', '));
