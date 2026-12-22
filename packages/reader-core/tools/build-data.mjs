#!/usr/bin/env node
// tools/build-data.mjs — 从外置内容目录的各书 book.json + 分回 Markdown 生成
//   <root>/data/library.json 与 <root>/data/relations.json
//
// 用法：
//   node packages/reader-core/tools/build-data.mjs --root <内容目录>
//
// 内容目录约定：
//   - 每个带 book.json 的顶层目录算一本书（跳过 data/links/node_modules/reader/...）；
//   - 书稿：<书目录>/<版本 dir>/NNN-....md，H1 形如 `# 第N<unit>　标题`（或 `# 卷首　…`）；
//   - 白话：<书目录>/<plainDir>/<版本 dir>/ 下同名文件；
//   - 关联：<root>/links/*.jsonl（每行一条）或 *.json；
//   - 产出清单中的 file/plainFile 是相对阅读器文档（reader/index.html）的 `../…` 路径，
//     去掉开头 `../` 即内容目录内的相对路径（与 host-contract 的 toContentPath 一致）。
import { readFile, writeFile, readdir, mkdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { parseChapterMarkdown } from '../lib/markdown.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const CHAPTER_RE = /^(\d{3})-(.+)\.md$/
const SKIP_DIRS = new Set(['reader', 'node_modules', 'skills', '原文', 'data', 'links'])

function parseArgs(argv) {
  let root = ''
  let notes = ''
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--root') root = argv[++i] || ''
    else if (arg.startsWith('--root=')) root = arg.slice('--root='.length)
    else if (arg === '--notes') notes = argv[++i] || ''
    else if (arg.startsWith('--notes=')) notes = arg.slice('--notes='.length)
    else if (arg === '--help' || arg === '-h') {
      console.log('用法：node tools/build-data.mjs --root <内容目录> [--notes <books-notes 仓库目录>]')
      console.log('  --notes 会把 <books-notes>/packs 的公共笔记清单与按书包写入 <内容目录>/data/public-notes/')
      process.exit(0)
    } else {
      throw new Error('未知参数：' + arg)
    }
  }
  if (!root) throw new Error('缺少 --root <内容目录>（例如 --root fixtures/hongloumeng-mini）')
  return { root: path.resolve(process.cwd(), root), notes: notes ? path.resolve(process.cwd(), notes) : '' }
}

const { root: ROOT, notes: NOTES } = parseArgs(process.argv.slice(2))
const DATA_DIR = path.join(ROOT, 'data')
const OUT = path.join(DATA_DIR, 'library.json')
const REL_OUT = path.join(DATA_DIR, 'relations.json')
const SEARCH_OUT = path.join(DATA_DIR, 'search-index.json')
const LINKS_DIR = path.join(ROOT, 'links')
const PUBLIC_NOTES_DIR = path.join(DATA_DIR, 'public-notes')

function publicNotesFilesFromManifest(manifest) {
  if (!manifest || typeof manifest !== 'object' || manifest.schemaVersion !== 1 ||
      !manifest.books || typeof manifest.books !== 'object' || Array.isArray(manifest.books)) {
    throw new Error('公共笔记清单格式不对：应含 schemaVersion: 1 与 books 对象')
  }
  const files = new Set()
  for (const entry of Object.values(manifest.books)) {
    if (!entry || typeof entry !== 'object') continue
    for (const key of ['annotations', 'bookmarks', 'curatedAnnotations', 'curatedBookmarks']) {
      const file = entry[key]
      if (typeof file !== 'string' || !file) continue
      if (file.includes('/') || file.includes('\\') || file === '.' || file === '..') {
        throw new Error('公共笔记清单文件名非法：' + file)
      }
      files.add(file)
    }
  }
  return [...files]
}

// 把 books-notes 构建好的 packs/（manifest + 按书包）复制进内容目录 data/public-notes/；
// 阅读器按相对路径 ../data/public-notes/ 读取（随内容目录一起被白名单放行）。
async function copyPublicNotes(notesDir) {
  const packsDir = path.join(notesDir, 'packs')
  const manifestText = await readFile(path.join(packsDir, 'manifest.json'), 'utf8')
  let manifest
  try { manifest = JSON.parse(manifestText) } catch (err) {
    throw new Error('公共笔记清单不是合法 JSON：' + err.message)
  }
  const files = publicNotesFilesFromManifest(manifest)
  const pending = []
  for (const file of files) {
    try {
      pending.push([file, await readFile(path.join(packsDir, file))])
    } catch {
      throw new Error('公共笔记清单声明的文件缺失：' + file)
    }
  }
  await rm(PUBLIC_NOTES_DIR, { recursive: true, force: true })
  await mkdir(PUBLIC_NOTES_DIR, { recursive: true })
  await writeFile(path.join(PUBLIC_NOTES_DIR, 'manifest.json'), manifestText, 'utf8')
  for (const [file, data] of pending) await writeFile(path.join(PUBLIC_NOTES_DIR, file), data)
  console.log('公共笔记: ' + Object.keys(manifest.books).length + ' 本书（data/public-notes，' + files.length + ' 个包文件）')
}

function posix(p) {
  return p.split(path.sep).join('/')
}

/** 内容目录内相对路径 → 阅读器文档相对路径（../…）。 */
function readerRelative(contentRel) {
  return '../' + posix(contentRel)
}

/** 清单里的 ../… 路径 → 内容目录内的绝对路径。 */
function contentAbs(readerRel) {
  if (typeof readerRel !== 'string' || !readerRel.startsWith('../')) {
    throw new Error('清单路径必须以 ../ 开头：' + readerRel)
  }
  return path.resolve(ROOT, readerRel.slice(3))
}

async function readBookMeta(dirName, metaPath) {
  let raw
  try {
    raw = await readFile(metaPath, 'utf8')
  } catch {
    return null
  }
  let meta
  try {
    meta = JSON.parse(raw)
  } catch (err) {
    throw new Error(dirName + '/book.json 不是合法 JSON: ' + err.message)
  }
  if (!meta || typeof meta !== 'object') throw new Error(dirName + '/book.json 内容为空')
  if (!meta.id || typeof meta.id !== 'string') throw new Error(dirName + '/book.json 缺少 id')
  if (!meta.title || typeof meta.title !== 'string') throw new Error(dirName + '/book.json 缺少 title')
  if (!Array.isArray(meta.editions) || !meta.editions.length) throw new Error(dirName + '/book.json 缺少 editions')
  const edIds = new Set()
  for (const ed of meta.editions) {
    if (!ed || !ed.id || !ed.dir || !ed.name) throw new Error(dirName + '/book.json 的 editions 条目需要 id/dir/name')
    if (edIds.has(ed.id)) throw new Error(dirName + '/book.json 版本 id 重复: ' + ed.id)
    edIds.add(ed.id)
  }
  return { ...meta, dir: dirName }
}

async function discoverBooks() {
  const entries = await readdir(ROOT, { withFileTypes: true })
  const books = []
  for (const ent of entries) {
    if (!ent.isDirectory()) continue
    if (ent.name.startsWith('.') || SKIP_DIRS.has(ent.name)) continue
    const metaPath = path.join(ROOT, ent.name, 'book.json')
    const meta = await readBookMeta(ent.name, metaPath)
    if (meta) books.push(meta)
  }
  if (!books.length) throw new Error('没有找到任何带 book.json 的书：' + ROOT)
  const ids = new Set()
  for (const b of books) {
    if (ids.has(b.id)) throw new Error('book.json 的 id 重复: ' + b.id)
    ids.add(b.id)
  }
  books.sort((a, b) => {
    const ao = Number.isFinite(a.order) ? a.order : 9999
    const bo = Number.isFinite(b.order) ? b.order : 9999
    return ao - bo || String(a.title).localeCompare(String(b.title), 'zh-CN')
  })
  return books
}

async function buildEdition(book, ed) {
  const folder = path.join(ROOT, book.dir, ed.dir)
  const plainBase = book.plainDir || '白话'
  const plainFolder = path.join(ROOT, book.dir, plainBase, ed.dir)
  const plainFiles = new Set(await readdir(plainFolder).catch(() => []))
  const files = (await readdir(folder))
    .filter((f) => CHAPTER_RE.test(f) && !f.startsWith('000-'))
    .sort((a, b) => a.localeCompare(b, 'en'))
  const unit = book.unit || '章'

  const chapters = []
  let totalChars = 0

  for (const f of files) {
    const m = CHAPTER_RE.exec(f)
    const n = Number(m[1])
    const md = await readFile(path.join(folder, f), 'utf8')
    const firstLine = md.split(/\r?\n/, 1)[0]
    const tm = /^#\s+(.+)$/.exec(firstLine)
    if (!tm) throw new Error('缺少一级标题: ' + f)

    const title = tm[1].trim()
    const idx = title.indexOf('\u3000')
    const label = idx > 0 ? title.slice(0, idx) : '第' + n + unit
    const name = (idx > 0 ? title.slice(idx + 1) : title).trim()
    const chars = (md.match(/[\u3400-\u9fff]/g) || []).length
    totalChars += chars

    const chapter = {
      n,
      label,
      name,
      file: readerRelative(posix(path.join(book.dir, ed.dir, f))),
    }

    if (plainFiles.has(f)) {
      const plainPath = path.join(plainFolder, f)
      const plainMd = await readFile(plainPath, 'utf8')
      const origParsed = parseChapterMarkdown(md)
      const plainParsed = parseChapterMarkdown(plainMd)
      if (plainParsed.title !== origParsed.title) {
        throw new Error('白话译文标题与原文不一致: ' + f)
      }
      if (plainParsed.paragraphs.length !== origParsed.paragraphs.length) {
        throw new Error('白话译文段落数与原文不一致（原文 ' + origParsed.paragraphs.length +
          ' 段，译文 ' + plainParsed.paragraphs.length + ' 段）: ' + f)
      }
      if (plainParsed.paragraphs.some((p) => !p.trim())) {
        throw new Error('白话译文存在空段落: ' + f)
      }
      chapter.plainFile = readerRelative(posix(path.join(book.dir, plainBase, ed.dir, f)))
    }

    chapters.push(chapter)
  }

  if (!chapters.length) throw new Error('没有找到章节: ' + folder)
  chapters.forEach((c, i) => {
    if (c.n !== i + 1) throw new Error(ed.name + ' 章节编号不连续: 期望 ' + (i + 1) + '，实际 ' + c.n)
  })

  const groups = []
  for (let i = 0; i < chapters.length; i += 10) {
    const slice = chapters.slice(i, i + 10)
    groups.push({
      label: '第 ' + slice[0].n + '–' + slice[slice.length - 1].n + ' ' + unit,
      from: slice[0].n,
      to: slice[slice.length - 1].n,
    })
  }

  return {
    id: ed.id,
    name: ed.name,
    fullName: ed.fullName || ed.name,
    note: ed.note || '',
    recommended: !!ed.recommended,
    chapterCount: chapters.length,
    totalChars,
    groups,
    chapters,
  }
}

// ---------- 跨书关联（Relation） ----------

async function loadRelationRecords() {
  const files = (await readdir(LINKS_DIR).catch(() => []))
    .filter((f) => f.endsWith('.jsonl') || f.endsWith('.json'))
    .sort((a, b) => a.localeCompare(b, 'en'))
  const records = []
  for (const f of files) {
    const raw = await readFile(path.join(LINKS_DIR, f), 'utf8')
    if (f.endsWith('.jsonl')) {
      const lines = raw.split(/\r?\n/)
      lines.forEach((line, i) => {
        const t = line.trim()
        if (!t || t.startsWith('#') || t.startsWith('//')) return
        try {
          records.push(JSON.parse(t))
        } catch (err) {
          throw new Error('links/' + f + ' 第 ' + (i + 1) + ' 行不是合法 JSON: ' + err.message)
        }
      })
    } else {
      const data = JSON.parse(raw)
      const arr = Array.isArray(data) ? data : (Array.isArray(data && data.relations) ? data.relations : [])
      for (const r of arr) records.push(r)
    }
  }
  return records
}

function truncateExcerpt(s, max = 90) {
  const t = String(s || '').replace(/\s+/g, ' ').trim()
  return t.length > max ? t.slice(0, max) + '…' : t
}

async function resolveAnchor(anchor, relId, role, ctx, paraCache) {
  if (!anchor || typeof anchor !== 'object') throw new Error('关系 ' + relId + ' 的 ' + role + ' 不是对象')
  const bookId = anchor.book || anchor.bookId
  const editionId = anchor.edition || anchor.editionId
  const chapterN = Number(anchor.chapter)
  const paragraph = Number(anchor.paragraph)
  if (!bookId || !editionId || !Number.isInteger(chapterN) || !Number.isInteger(paragraph) || paragraph < 0) {
    throw new Error('关系 ' + relId + ' 的 ' + role + ' 缺少 book/edition/chapter/paragraph')
  }
  const book = ctx.booksById.get(bookId)
  if (!book) throw new Error('关系 ' + relId + ' 的 ' + role + ' 指向不存在的书: ' + bookId)
  const edition = book.editions.find((e) => e.id === editionId)
  if (!edition) throw new Error('关系 ' + relId + ' 的 ' + role + ' 指向不存在的版本: ' + bookId + '/' + editionId)
  const chapter = edition.chapters.find((c) => c.n === chapterN)
  if (!chapter) throw new Error('关系 ' + relId + ' 的 ' + role + ' 指向不存在的章节: ' + bookId + '/' + editionId + '/' + chapterN)

  const cacheKey = bookId + ':' + editionId + ':' + chapterN
  let paragraphs = paraCache.get(cacheKey)
  if (!paragraphs) {
    const md = await ctx.readChapter(chapter)
    paragraphs = parseChapterMarkdown(md).paragraphs
    paraCache.set(cacheKey, paragraphs)
  }
  if (paragraph >= paragraphs.length) {
    throw new Error('关系 ' + relId + ' 的 ' + role + ' 段落越界: 第 ' + paragraph + ' 段（共 ' + paragraphs.length + ' 段）')
  }
  const text = paragraphs[paragraph]
  let start = null
  let end = null
  let exact = null
  if (anchor.exact != null && anchor.exact !== '') {
    exact = String(anchor.exact)
    const hits = []
    let from = 0
    while (true) {
      const idx = text.indexOf(exact, from)
      if (idx < 0) break
      hits.push(idx)
      from = idx + 1
    }
    if (!hits.length) {
      throw new Error('关系 ' + relId + ' 的 ' + role + ' 在段落中找不到原文片段: 「' + exact.slice(0, 40) + '」')
    }
    let chosen = hits
    if (anchor.prefix != null || anchor.suffix != null) {
      chosen = hits.filter((idx) => {
        const preOk = anchor.prefix == null || text.slice(0, idx).endsWith(String(anchor.prefix))
        const sufOk = anchor.suffix == null || text.slice(idx + exact.length).startsWith(String(anchor.suffix))
        return preOk && sufOk
      })
    }
    if (chosen.length !== 1) {
      throw new Error('关系 ' + relId + ' 的 ' + role + ' 片段匹配到 ' + chosen.length + ' 处，请补充更长的 exact 或 prefix/suffix: 「' + exact.slice(0, 40) + '」')
    }
    start = chosen[0]
    end = start + exact.length
  }
  return {
    bookId,
    editionId,
    chapter: chapterN,
    paragraph,
    start,
    end,
    exact,
    excerpt: exact || truncateExcerpt(text),
    text,
  }
}

async function buildRelations(books, records) {
  const ctx = {
    booksById: new Map(books.map((b) => [b.id, b])),
    readChapter: (chapter) => readFile(contentAbs(chapter.file), 'utf8'),
  }
  const paraCache = new Map()
  const ids = new Set()
  const relations = []
  for (const rec of records) {
    if (!rec || typeof rec !== 'object') throw new Error('links 中存在非对象记录')
    const id = String(rec.id || '').trim()
    if (!id) throw new Error('links 中存在缺少 id 的关系记录')
    if (ids.has(id)) throw new Error('关系 id 重复: ' + id)
    ids.add(id)
    const source = await resolveAnchor(rec.from || rec.source, id, 'from', ctx, paraCache)
    const target = await resolveAnchor(rec.to || rec.target, id, 'to', ctx, paraCache)
    relations.push({
      id,
      kind: rec.kind || 'commentary',
      label: rec.label || '',
      note: rec.note || '',
      source,
      target,
    })
  }
  return relations
}

async function buildSearchIndex(books) {
  const out = []
  for (const book of books) {
    const editions = []
    for (const edition of book.editions) {
      const chapters = []
      for (const chapter of edition.chapters) {
        const md = await readFile(contentAbs(chapter.file), 'utf8')
        const parsed = parseChapterMarkdown(md)
        chapters.push({
          n: chapter.n,
          label: chapter.label,
          name: chapter.name,
          paragraphs: parsed.paragraphs.map((p) => p.trim()).filter(Boolean),
        })
      }
      editions.push({ id: edition.id, name: edition.name, chapters })
    }
    out.push({ id: book.id, title: book.title, editions })
  }
  return { version: 1, generatedAt: new Date().toISOString(), books: out }
}

async function main() {
  const bookMetas = await discoverBooks()
  const books = []
  for (const book of bookMetas) {
    const editions = []
    for (const ed of book.editions) editions.push(await buildEdition(book, ed))
    books.push({
      id: book.id,
      title: book.title,
      author: book.author || '',
      era: book.era || '',
      blurb: book.blurb || '',
      type: book.type || 'primary',
      about: Array.isArray(book.about) ? book.about : [],
      unit: book.unit || '章',
      links: Array.isArray(book.links) ? book.links.filter((l) => l && l.label && l.href) : [],
      editions,
    })
  }

  const manifest = {
    name: '书房',
    generatedAt: new Date().toISOString(),
    books,
  }

  const relationRecords = await loadRelationRecords()
  const relations = await buildRelations(books, relationRecords)
  const relationsManifest = {
    generatedAt: new Date().toISOString(),
    relations,
  }

  const searchIndex = await buildSearchIndex(books)

  await mkdir(DATA_DIR, { recursive: true })
  await writeFile(OUT, JSON.stringify(manifest, null, 2) + '\n', 'utf8')
  const relationsText = JSON.stringify(relationsManifest, null, 2) + '\n'
  const searchText = JSON.stringify(searchIndex) + '\n'
  await writeFile(REL_OUT, relationsText, 'utf8')
  await writeFile(SEARCH_OUT, searchText, 'utf8')
  // .gz 旁路：阅读器优先拉压缩版解压（见 lib/fetch-gz.js），原 JSON 保留供回退
  await writeFile(REL_OUT + '.gz', gzipSync(relationsText, { level: 9 }))
  await writeFile(SEARCH_OUT + '.gz', gzipSync(searchText, { level: 9 }))

  for (const b of books) {
    for (const e of b.editions) {
      console.log(b.title + ' / ' + e.name + ': ' + e.chapterCount + ' ' + b.unit + ', ' + e.totalChars + ' 字')
    }
  }
  console.log('跨书关联: ' + relations.length + ' 条（全部校验通过）')
  console.log('搜索索引: ' + books.length + ' 本书（' + path.basename(SEARCH_OUT) + '）')
  if (NOTES) await copyPublicNotes(NOTES)
  console.log('已写入 ' + posix(path.relative(process.cwd(), OUT)) + '、' + posix(path.relative(process.cwd(), REL_OUT)) + ' 与 ' + posix(path.relative(process.cwd(), SEARCH_OUT)))
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : err)
  process.exit(1)
})
