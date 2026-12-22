import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { parseSearchTerms, buildSnippet, highlightSegments, searchContent } from '../lib/search.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const FIXTURE_INDEX = path.resolve(HERE, '..', '..', '..', 'fixtures', 'hongloumeng-mini', 'data', 'search-index.json')

function sampleIndex() {
  return {
    version: 1,
    books: [
      { id: 'b1', title: '示例书', editions: [{ id: 'main', name: '通行本', chapters: [
        { n: 1, label: '第一回', name: '开端', paragraphs: ['Alpha beta', '只有 一段 话', 'alpha GAMMA', 'beta only', 'alpha again', 'alpha extra', 'alpha sixth'] },
        { n: 2, label: '第二回', name: '继续', paragraphs: ['伽马 alpha beta'] },
      ] }] },
      { id: 'b2', title: '另一本', editions: [{ id: 'main', name: '本子', chapters: [
        { n: 1, label: '卷一', name: '卷', paragraphs: ['Beta Alpha 在这里'] },
      ] }] },
    ],
  }
}

test('parseSearchTerms：转小写、按空白拆分、去重、忽略空串', () => {
  assert.deepEqual(parseSearchTerms('  Alpha   BETA alpha  '), ['alpha', 'beta'])
  assert.deepEqual(parseSearchTerms(''), [])
  assert.deepEqual(parseSearchTerms(null), [])
})

test('buildSnippet / highlightSegments：截取命中片段并切分高亮', () => {
  const long = '开头'.repeat(40) + '关键词' + '结尾'.repeat(40)
  const snippet = buildSnippet(long, ['关键词'], { radius: 10 })
  assert.match(snippet, /^…/)
  assert.match(snippet, /…$/)
  assert.ok(snippet.includes('关键词'))
  const parts = highlightSegments('Alpha beta alpha', ['alpha'])
  assert.deepEqual(parts, [
    { text: 'Alpha', hit: true },
    { text: ' beta ', hit: false },
    { text: 'alpha', hit: true },
  ])
  // 重叠命中词合并为一个高亮片段
  assert.deepEqual(highlightSegments('abcd', ['abc', 'bcd']), [{ text: 'abcd', hit: true }])
  assert.deepEqual(highlightSegments('plain', ['zzz']), [{ text: 'plain', hit: false }])
  assert.deepEqual(highlightSegments('', ['a']), [{ text: '', hit: false }])
})

test('searchContent：AND 多词、忽略大小写、按章节限流、总结果限流', () => {
  const idx = sampleIndex()
  const hits = searchContent(idx, 'alpha beta')
  assert.equal(hits.length, 3)
  assert.deepEqual(hits.map((h) => [h.bookId, h.chapter, h.paragraph]), [['b1', 1, 0], ['b1', 2, 0], ['b2', 1, 0]])
  assert.equal(hits[0].bookTitle, '示例书')
  assert.equal(hits[0].editionName, '通行本')
  assert.equal(hits[0].chapterLabel, '第一回')
  assert.ok(hits[0].snippet.toLowerCase().includes('alpha'))

  // 单个词：同一章最多返回 perChapter 条（默认 5），且按 limit 截断
  const single = searchContent(idx, 'alpha')
  assert.equal(single.length, 7) // 第一章 5 条（第 6 段被 perChapter 截断）+ 第二章 1 条 + 另一本 1 条
  const limited = searchContent(idx, 'alpha', { limit: 2 })
  assert.equal(limited.length, 2)
  assert.equal(searchContent(idx, 'ALPHA', { perChapter: 1 }).filter((h) => h.chapter === 1 && h.bookId === 'b1').length, 1)
  assert.equal(searchContent(idx, '不存在').length, 0)
  assert.equal(searchContent(idx, '').length, 0)
  assert.equal(searchContent(null, 'alpha').length, 0)
})

test('searchContent 排序：词频、稀有度与段落长度共同决定顺序，同分保序', () => {
  const mk = (parasByChapter) => ({
    version: 1,
    books: [{ id: 'b', title: 'B', editions: [{ id: 'e', name: 'E', chapters: parasByChapter.map((paragraphs, i) => ({ n: i + 1, label: '第' + (i + 1) + '章', name: '', paragraphs })) }] }],
  })
  // 重复命中同一词的段落排在单次命中之前
  const repeated = searchContent(mk([['x x x x', 'x y']]), 'x')
  assert.deepEqual(repeated.map((h) => h.paragraph), [0, 1])
  assert.ok(repeated[0].score > repeated[1].score)

  // 稀有词（文档频率低）权重高于常见词：rare 出现 3 次的段落压过 common 出现 3 次的段落
  const rare = searchContent(mk([
    ['common common common rare', 'common rare rare rare'],
    ['common filler', 'common more', 'common text', 'common words'],
  ]), 'common rare')
  assert.deepEqual(rare.map((h) => [h.chapter, h.paragraph]), [[1, 1], [1, 0]])

  // 同分时保持扫描原序
  const tied = searchContent(mk([['same text here', 'same text here']]), 'same')
  assert.deepEqual(tied.map((h) => h.paragraph), [0, 1])

  // 每章上限在排序后生效：保留得分最高的 2 条，而不是位置最靠前的 2 条
  const capped = searchContent(mk([['x', 'x x', 'x x x x x']]), 'x', { perChapter: 2 })
  assert.deepEqual(capped.map((h) => h.paragraph), [2, 1])
})

test('夹具搜索索引：可以搜到卷首与导读节选正文', () => {
  const index = JSON.parse(readFileSync(FIXTURE_INDEX, 'utf8'))
  const hlm = searchContent(index, '字字看来皆是血')
  assert.equal(hlm.length, 1)
  assert.equal(hlm[0].bookId, 'hongloumeng')
  assert.equal(hlm[0].chapter, 1)
  assert.equal(hlm[0].paragraph, 11)
  assert.ok(hlm[0].snippet.includes('字字看来皆是血'))
  const daodu = searchContent(index, '甄士隐')
  assert.ok(daodu.some((r) => r.bookId === 'hongloumeng-daodu'))
  assert.equal(searchContent(index, '不存在的词组合xyz').length, 0)
})
