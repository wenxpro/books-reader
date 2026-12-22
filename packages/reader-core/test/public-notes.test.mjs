import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  normalizeContributor, normalizePublicPack, normalizePublicAnnotation, normalizePublicBookmark,
  publicAnchorKey, groupPublicAnnotationsByAnchor, publicRenderMarks, publicAnnotationsAtAnchor,
  attributionLine, copyInNote, flattenPublicPack, filterPublicEntries, publicContributors,
} from '../lib/public-notes.js'

function samplePack() {
  return {
    annotations: [
      {
        id: 'a1', bookId: 'hlm', editionId: 'hj', chapter: 1, paragraph: 2, start: 3, end: 7, exact: '甲乙丙丁',
        excerpt: '前文甲乙丙丁后文', note: '这条有笔记', color: 'sky', contributor: { id: 'alice', name: 'Alice' },
      },
      {
        id: 'a2', bookId: 'hlm', editionId: 'hj', chapter: 1, paragraph: 2, start: 3, end: 7, exact: '甲乙丙丁',
        note: '', color: 'amber', spoiler: true, contributor: { id: 'bob', name: 'Bob', url: 'https://example.com/bob' },
      },
      {
        id: 'a3', bookId: 'hlm', editionId: 'hj', chapter: 1, paragraph: 4, start: 0, end: 2, exact: '子丑',
        note: '第二章的注', color: 'rose', contributor: { id: 'alice', name: 'Alice' },
      },
      { id: 'bad', bookId: 'hlm', editionId: 'hj', chapter: 1, paragraph: 0, start: 0, end: 2, exact: '无贡献者', contributor: null },
    ],
    bookmarks: [
      { id: 'b1', bookId: 'hlm', editionId: 'hj', chapter: 1, paragraph: 2, text: '书签摘录', contributor: { id: 'bob', name: 'Bob' } },
    ],
  }
}

test('normalizePublicPack：丢弃缺贡献者/锚点非法的条目并保留合法条目', () => {
  const pack = normalizePublicPack(samplePack())
  assert.deepEqual(pack.annotations.map((a) => a.id), ['a1', 'a2', 'a3'])
  assert.deepEqual(pack.bookmarks.map((b) => b.id), ['b1'])
  assert.equal(pack.annotations[0].color, 'sky')
  assert.equal(pack.annotations[1].spoiler, true)
  assert.deepEqual(pack.annotations[1].contributor, { id: 'bob', name: 'Bob', url: 'https://example.com/bob' })
  assert.equal(normalizePublicAnnotation({ ...samplePack().annotations[0], start: 5, end: 5 }), null)
  assert.equal(normalizePublicAnnotation({ ...samplePack().annotations[0], exact: '' }), null)
  assert.equal(normalizePublicAnnotation({ ...samplePack().annotations[0], chapter: 0 }), null)
  assert.equal(normalizePublicBookmark({ ...samplePack().bookmarks[0], contributor: { id: 'x' } }), null)
  assert.equal(normalizeContributor({ id: 'x', name: 'X', url: 'javascript:alert(1)' }).url, undefined)
})

test('publicRenderMarks：同锚点多条合并、署名角标计数、只含当前章节', () => {
  const pack = normalizePublicPack(samplePack())
  const marks = publicRenderMarks(pack, 'hlm', 'hj', 1)
  assert.equal(marks.length, 2)
  const merged = marks.find((m) => m.paragraph === 2)
  assert.equal(merged.key, publicAnchorKey(pack.annotations[0]))
  assert.equal(merged.count, 2)
  assert.equal(merged.by, 'Alice +1')
  assert.equal(merged.start, 3)
  assert.equal(merged.end, 7)
  assert.equal(merged.color, 'sky')
  assert.equal(publicRenderMarks(pack, 'hlm', 'hj', 2).length, 0)
  const at = publicAnnotationsAtAnchor(pack, merged.key)
  assert.deepEqual(at.map((a) => a.id), ['a1', 'a2'])
})

test('groupPublicAnnotationsByAnchor 与 attributionLine / copyInNote', () => {
  const pack = normalizePublicPack(samplePack())
  const groups = groupPublicAnnotationsByAnchor(pack.annotations)
  assert.equal(groups.size, 2)
  assert.equal(groups.get(publicAnchorKey(pack.annotations[0])).length, 2)

  assert.equal(attributionLine(pack.annotations[0].contributor), '— Alice（公共笔记）')
  assert.equal(attributionLine(null), '— 佚名（公共笔记）')
  assert.equal(copyInNote('这条有笔记', pack.annotations[0].contributor), '这条有笔记\n— Alice（公共笔记）')
  assert.equal(copyInNote('', pack.annotations[1].contributor), '— Bob（公共笔记）')
  assert.equal(copyInNote('  带空白  ', { name: 'A' }), '带空白\n— A（公共笔记）')
})

test('flattenPublicPack / filterPublicEntries / publicContributors：广场筛选与贡献者汇总', () => {
  const pack = normalizePublicPack(samplePack())
  const entries = flattenPublicPack(pack, 'hlm')
  assert.equal(entries.length, 4)
  assert.equal(entries[3].kind, 'bookmark')
  assert.equal(filterPublicEntries(entries, {}).length, 4)
  assert.deepEqual(filterPublicEntries(entries, { contributorId: 'alice' }).map((e) => e.id), ['a1', 'a3'])
  assert.deepEqual(filterPublicEntries(entries, { color: 'amber' }).map((e) => e.id), ['a2'])
  assert.deepEqual(filterPublicEntries(entries, { kind: 'bookmark' }).map((e) => e.id), ['b1'])
  assert.deepEqual(filterPublicEntries(entries, { query: '笔记' }).map((e) => e.id), ['a1'])
  assert.deepEqual(filterPublicEntries(entries, { query: '注' }).map((e) => e.id), ['a3'])
  assert.deepEqual(filterPublicEntries(entries, { query: 'bob' }).map((e) => e.id), ['a2', 'b1'])
  assert.deepEqual(filterPublicEntries(entries, { query: '摘录' }).map((e) => e.id), ['b1'])
  assert.deepEqual(filterPublicEntries(entries, { query: '不存在' }), [])
  assert.deepEqual(publicContributors(entries).map((c) => [c.id, c.count]), [['alice', 2], ['bob', 2]])
})
