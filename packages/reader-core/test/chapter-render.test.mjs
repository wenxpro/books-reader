import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  escHtml, buildRelationIndex, chapterRelations, endpointsAt, relChipHtml,
  decorateInnerHtml, highlightMap, chapterBodyHtml,
} from '../lib/chapter-render.js'

const REL = {
  id: 'rel-1', kind: 'commentary', label: '解读',
  source: { bookId: 'a', editionId: 'main', chapter: 1, paragraph: 0, start: 2, end: 4, exact: '甲乙' },
  target: { bookId: 'a-daodu', editionId: 'main', chapter: 2, paragraph: 0, start: null, end: null, exact: null },
}

test('chapter-render: 转义与关联索引', () => {
  assert.equal(escHtml('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;')
  assert.equal(escHtml(null), '')
  const idx = buildRelationIndex([REL])
  assert.equal(idx.byId.get('rel-1'), REL)
  const eps = chapterRelations(idx.index, 'a', 'main', 1)
  assert.equal(eps.length, 1)
  assert.equal(eps[0].relId, 'rel-1')
  assert.equal(eps[0].side, 'source')
  assert.equal(eps[0].paragraph, 0)
  assert.equal(chapterRelations(idx.index, 'a', 'main', 9).length, 0)
  assert.equal(endpointsAt(eps, 0).length, 1)
  assert.equal(endpointsAt(eps, 1).length, 0)
  assert.equal(relChipHtml(eps), '<button type="button" class="rel-chip" data-action="open-relations" data-rels="rel-1">解读 · 1</button>')
  assert.equal(relChipHtml([eps[0], { relId: 'rel-2', side: 'target' }]), '<button type="button" class="rel-chip" data-action="open-relations" data-rels="rel-1,rel-2">关联 · 2</button>')
  assert.equal(relChipHtml([]), '')
})

test('chapter-render: 正文片段按关联锚点与用户划线切分', () => {
  const eps = [{ relId: 'rel-1', side: 'source', paragraph: 0, start: 2, end: 4, exact: '甲乙' }]
  assert.equal(decorateInnerHtml('一二甲乙\n丙丁', [], []), '一二甲乙<br>丙丁')
  const relHtml = decorateInnerHtml('一二甲乙丙丁', eps, [])
  assert.match(relHtml, /^一二<mark class="xref" role="button" tabindex="0" data-action="open-relations" data-rels="rel-1">甲乙<\/mark>丙丁$/)
  const hl = { id: 'h1', paragraph: 0, start: 4, end: 6, exact: '丙丁', color: 'sky', note: '注' }
  const hlHtml = decorateInnerHtml('一二甲乙丙丁', [], [hl])
  assert.equal(hlHtml, '一二甲乙<mark class="user-hl has-note" data-color="sky" role="button" tabindex="0" data-action="open-note" data-hl="h1">丙丁</mark>')
  // 关联与用户划线重叠：重叠片段保留 xref 并标记 has-user-hl，超出部分仍是 user-hl
  const overlap = decorateInnerHtml('一二甲乙丙丁', eps, [{ id: 'h2', paragraph: 0, start: 2, end: 6, color: 'bad', note: '' }])
  assert.equal(overlap, '一二<mark class="xref has-user-hl" role="button" tabindex="0" data-action="open-relations" data-rels="rel-1">甲乙</mark><mark class="user-hl" data-color="amber" role="button" tabindex="0" data-action="open-note" data-hl="h2">丙丁</mark>')
  // 颜色归一化 + 非法区间忽略
  assert.equal(highlightMap([hl])[0].length, 1)
  assert.equal(decorateInnerHtml('abc', [], [{ id: 'x', start: -1, end: 2, color: 'amber' }]), 'abc')
})

test('chapter-render: 原文 / 白话 / 逐段对照渲染', () => {
  const orig = ['一二甲乙', '丙丁']
  const plain = ['白话一', '白话二']
  const eps = [{ relId: 'rel-1', side: 'source', paragraph: 0, start: 2, end: 4, exact: '甲乙' }, { relId: 'rel-2', side: 'target', paragraph: 1, start: null, end: null, exact: null }]
  const ann = [{ id: 'h1', paragraph: 0, start: 0, end: 2, exact: '一二', color: 'rose', note: '' }]

  const origHtml = chapterBodyHtml('original', orig, plain, eps, ann)
  assert.match(origHtml, /^<div class="chapter-body">/)
  assert.match(origHtml, /<mark class="user-hl" data-color="rose" role="button" tabindex="0" data-action="open-note" data-hl="h1">一二<\/mark>/)
  assert.match(origHtml, /data-rels="rel-1"/)
  // 段落级（无 span）的关联在第 2 段后渲染成标签；有 span 的关联不重复渲染标签
  assert.match(origHtml, /<\/p><button type="button" class="rel-chip" data-action="open-relations" data-rels="rel-2">/)
  assert.doesNotMatch(origHtml, /data-rels="rel-1">解读/)

  const plainHtml = chapterBodyHtml('plain', orig, plain, eps, ann)
  assert.match(plainHtml, /^<div class="chapter-body chapter-body--plain">/)
  assert.match(plainHtml, /<p data-p="0">白话一<\/p><button type="button" class="rel-chip" data-action="open-relations" data-rels="rel-1">/)
  assert.doesNotMatch(plainHtml, /class="user-hl"/)
  assert.match(plainHtml, /<p data-p="1">白话二<\/p><button[^>]*data-rels="rel-2"/)

  const parallelHtml = chapterBodyHtml('parallel', orig, plain, eps, ann)
  assert.match(parallelHtml, /^<div class="chapter-body chapter-body--parallel">/)
  assert.match(parallelHtml, /<div class="para-pair" data-p="0">/)
  assert.match(parallelHtml, /<p class="para-orig">/)
  assert.match(parallelHtml, /<p class="para-plain">白话一<\/p>/)
  assert.match(parallelHtml, /data-rels="rel-2"/)

  // 没有白话时回退原文
  assert.match(chapterBodyHtml('plain', orig, null, [], []), /^<div class="chapter-body">/)
})

test('chapter-render: 无关联 / 无划线时输出保持纯文本转义', () => {
  const html = chapterBodyHtml('original', ['a < b & "c"'], null, [], [])
  assert.equal(html, '<div class="chapter-body"><p data-p="0">a &lt; b &amp; &quot;c&quot;</p></div>')
})

test('chapter-render: 公共划线层虚线渲染、本地划线优先、署名只在末段、关联优先', () => {
  const text = '一二三四五六七八九十'
  const pub = [{ key: 'hlm|hj|1|0|2|6', start: 2, end: 6, color: 'sky', count: 2, by: 'Alice +1' }]
  const html = decorateInnerHtml(text, [], [], pub)
  assert.match(html, /<mark class="public-hl is-multi" data-color="sky" role="button" tabindex="0" data-action="open-public-note" data-pub="hlm\|hj\|1\|0\|2\|6" data-by="Alice \+1">三四五六<\/mark>七八九十/)
  assert.equal((html.match(/data-by=/g) || []).length, 1)

  // 本地我的划线与公共层重叠：本地优先，公共层只在未覆盖片段生效
  const mine = [{ id: 'm1', start: 2, end: 4, color: 'amber', note: '我的' }]
  const mixed = decorateInnerHtml(text, [], mine, pub)
  assert.match(mixed, /<mark class="user-hl has-note" data-color="amber"[^>]*data-hl="m1">三四<\/mark>/)
  assert.match(mixed, /<mark class="public-hl is-multi"[^>]*>五六<\/mark>/)
  assert.ok(!/data-pub="hlm\|hj\|1\|0\|2\|6">三四/.test(mixed))

  // 关联锚点优先于公共层
  const eps = [{ relId: 'rel-1', paragraph: 0, start: 3, end: 5, exact: '四五' }]
  const relHtml = decorateInnerHtml(text, eps, [], pub)
  assert.match(relHtml, /<mark class="xref"[^>]*>四五<\/mark>/)

  // 正文整章接入公共层
  const chapter = chapterBodyHtml('original', [text], null, [], [], [{ paragraph: 0, key: 'k', start: 2, end: 6, color: 'rose', count: 1, by: 'Bob' }])
  assert.match(chapter, /data-action="open-public-note" data-pub="k"/)
  assert.match(chapter, /data-by="Bob"/)
})
