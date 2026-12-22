import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  CONTENT_MANIFEST_URL, toContentPath, validateLibrary, buildContentAllowList, publicNotesAllowPaths,
} from '../../host-contract/index.js'
import { parseChapterMarkdown } from '../lib/markdown.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(HERE, '..', '..', '..')
const FIXTURE = path.join(REPO, 'fixtures', 'hongloumeng-mini')
const readFixture = (rel) => readFileSync(path.join(FIXTURE, rel), 'utf8')
const library = JSON.parse(readFixture('data/library.json'))
const relations = JSON.parse(readFixture('data/relations.json')).relations

test('夹具清单符合 host-contract：只含红楼梦（卷首）与红楼梦导读（一小段解读）', () => {
  assert.deepEqual(validateLibrary(library), [])
  assert.deepEqual(library.books.map((b) => b.id).sort(), ['hongloumeng', 'hongloumeng-daodu'])
  const hlm = library.books.find((b) => b.id === 'hongloumeng')
  assert.equal(hlm.title, '红楼梦')
  assert.deepEqual(hlm.editions.map((e) => e.id), ['huijiao'])
  const ch = hlm.editions[0].chapters[0]
  assert.equal(ch.n, 1)
  assert.equal(ch.label, '卷首')
  assert.match(ch.name, /戚蓼生序/)
  assert.equal(ch.file, '../红楼梦/脂评汇本/001-卷首.md')

  const daodu = library.books.find((b) => b.id === 'hongloumeng-daodu')
  assert.equal(daodu.type, 'commentary')
  assert.deepEqual(daodu.about, ['hongloumeng'])
  assert.equal(daodu.editions[0].chapters.length, 1)
  assert.equal(daodu.editions[0].chapters[0].label, '第一回')
  assert.match(daodu.editions[0].chapters[0].name, /精读一/)
})

test('夹具章节文件：H1 与清单一致、可解析出正文段落，且确为节选', () => {
  let checked = 0
  for (const book of library.books) {
    for (const edition of book.editions) {
      for (const chapter of edition.chapters) {
        const rel = toContentPath(chapter.file)
        assert.ok(rel, '非法书稿相对路径：' + chapter.file)
        const text = readFixture(rel)
        const first = text.split(/\r?\n/, 1)[0]
        assert.equal(first, '# ' + chapter.label + '\u3000' + chapter.name)
        const parsed = parseChapterMarkdown(text)
        assert.equal(parsed.title, chapter.label + '\u3000' + chapter.name)
        assert.ok(parsed.paragraphs.length > 0)
        assert.ok(!parsed.paragraphs.join('\n').includes('[目录]'))
        checked += 1
      }
    }
  }
  assert.equal(checked, 2)

  const daoduText = readFixture('红楼梦导读/正文/001-第一回精读一.md')
  const daoduParas = parseChapterMarkdown(daoduText).paragraphs
  assert.equal(daoduParas.length, 2, '解读夹具只保留原文开头两段')
  assert.ok(daoduParas[0].startsWith('第一回里最容易被当作过场人物的，是甄士隐'))
  assert.ok(daoduParas[1].startsWith('士隐出场时，条件好得几乎不必有故事'))
})

test('夹具跨书关联：锚点可匹配、目标段落存在', () => {
  assert.ok(Array.isArray(relations))
  assert.equal(relations.length, 2)
  const paraCache = new Map()
  for (const rel of relations) {
    assert.ok(rel.id && rel.label)
    for (const side of ['source', 'target']) {
      const ep = rel[side]
      assert.ok(ep && ep.bookId && ep.editionId)
      const book = library.books.find((b) => b.id === ep.bookId)
      assert.ok(book, rel.id + ' ' + side + ' 书不存在')
      const ed = book.editions.find((e) => e.id === ep.editionId)
      assert.ok(ed, rel.id + ' ' + side + ' 版本不存在')
      const ch = ed.chapters.find((c) => c.n === ep.chapter)
      assert.ok(ch, rel.id + ' ' + side + ' 章节不存在')
      const cacheKey = ep.bookId + ':' + ep.editionId + ':' + ep.chapter
      let paras = paraCache.get(cacheKey)
      if (!paras) {
        paras = parseChapterMarkdown(readFixture(toContentPath(ch.file))).paragraphs
        paraCache.set(cacheKey, paras)
      }
      assert.ok(Number.isInteger(ep.paragraph) && ep.paragraph >= 0 && ep.paragraph < paras.length)
      assert.equal(ep.text, paras[ep.paragraph])
      if (ep.exact != null) {
        assert.ok(Number.isInteger(ep.start) && Number.isInteger(ep.end))
        assert.equal(paras[ep.paragraph].slice(ep.start, ep.end), ep.exact)
      }
    }
    assert.equal(rel.source.bookId, 'hongloumeng')
    assert.equal(rel.target.bookId, 'hongloumeng-daodu')
  }
})

test('内容白名单只放行夹具声明的书稿、书页链接与清单/关联文件', () => {
  const publicNotes = JSON.parse(readFileSync(path.join(FIXTURE, 'data', 'public-notes', 'manifest.json'), 'utf8'))
  const allow = buildContentAllowList(library, CONTENT_MANIFEST_URL, publicNotesAllowPaths(publicNotes, CONTENT_MANIFEST_URL))
  for (const rel of [
    'data/library.json', 'data/relations.json',
    'data/public-notes/manifest.json', 'data/public-notes/hongloumeng.json.gz', 'data/public-notes/hongloumeng.curated.json.gz',
    '红楼梦/脂评汇本/001-卷首.md', '红楼梦/README.md',
    '红楼梦导读/正文/001-第一回精读一.md', '红楼梦导读/README.md',
  ]) {
    assert.ok(allow.has(rel), '应放行 ' + rel)
  }
  for (const rel of ['README.md', 'links/hongloumeng-mini.jsonl', '红楼梦/book.json', '.git/config', 'data/public-notes/unknown.json.gz']) {
    assert.equal(allow.has(rel), false, '不应放行 ' + rel)
  }
})
