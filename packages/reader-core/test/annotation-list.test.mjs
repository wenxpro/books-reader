import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  groupAnnotationsForList, annotationColorCounts, filterAnnotationGroups, formatAnnotationParagraphs,
} from '../lib/annotation-list.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const CORE = path.resolve(HERE, '..')
const read = (rel) => readFileSync(path.join(CORE, rel), 'utf8')

const ann = (over) => Object.assign({
  id: 'a', bookId: 'b', editionId: 'e', chapter: 1, paragraph: 0, start: 0, end: 2, exact: '甲乙',
  note: '', color: 'amber', createdAt: 1, updatedAt: 1,
}, over)

test('annotation-list: 跨段 groupId 合并为一条，单段 / 旧记录各自一条并排序', () => {
  const list = [
    ann({ id: 's2', paragraph: 2, start: 10, exact: '后段', color: 'sky', createdAt: 5 }),
    ann({ id: 'g3', paragraph: 2, start: 0, end: 4, exact: '跨段三', groupId: 'grp', color: 'rose', note: '整组笔记', createdAt: 3 }),
    ann({ id: 's1', paragraph: 0, start: 8, exact: '前段', color: 'sage', createdAt: 4 }),
    ann({ id: 'g1', paragraph: 0, start: 2, end: 5, exact: '跨段一', groupId: 'grp', color: 'rose', note: '', createdAt: 1 }),
    ann({ id: 'g2', paragraph: 1, start: 0, end: 6, exact: '跨段二', groupId: 'grp', color: 'rose', note: '', createdAt: 2 }),
  ]
  const groups = groupAnnotationsForList(list)
  assert.equal(groups.length, 3)
  // 排序：章 / 段 / 起点
  assert.deepEqual(groups.map((g) => g.exact), ['跨段一\n跨段二\n跨段三', '前段', '后段'])
  const g = groups[0]
  assert.equal(g.id, 'g1')
  assert.deepEqual(g.ids, ['g1', 'g2', 'g3'])
  assert.equal(g.paragraph, 0)
  assert.equal(g.paragraphEnd, 2)
  assert.equal(g.note, '整组笔记')
  assert.equal(g.color, 'rose')
  assert.equal(g.createdAt, 1)
  assert.equal(groups[1].color, 'sage')
  assert.equal(groups[1].paragraphEnd, 0)
  // 空 / 非法输入
  assert.deepEqual(groupAnnotationsForList(null), [])
  assert.deepEqual(groupAnnotationsForList([null, undefined]), [])
})

test('annotation-list: 按颜色筛选与计数（未知颜色按 amber）', () => {
  const groups = groupAnnotationsForList([
    ann({ id: 'a1', exact: '一', color: 'amber' }),
    ann({ id: 'a2', paragraph: 1, exact: '二', color: 'rose' }),
    ann({ id: 'a3', paragraph: 2, exact: '三', color: 'rose' }),
    ann({ id: 'a4', paragraph: 3, exact: '四', color: 'neon' }),
    ann({ id: 'a5', paragraph: 4, exact: '五' }),
  ])
  assert.deepEqual(annotationColorCounts(groups), { all: 5, amber: 3, rose: 2, sage: 0, sky: 0, lilac: 0 })
  assert.equal(filterAnnotationGroups(groups, 'all').length, 5)
  assert.equal(filterAnnotationGroups(groups, '').length, 5)
  assert.equal(filterAnnotationGroups(groups, 'bogus').length, 5)
  assert.deepEqual(filterAnnotationGroups(groups, 'rose').map((g) => g.id), ['a2', 'a3'])
  assert.deepEqual(filterAnnotationGroups(groups, 'lilac'), [])
  assert.deepEqual(annotationColorCounts(null), { all: 0, amber: 0, rose: 0, sage: 0, sky: 0, lilac: 0 })
})

test('annotation-list: 段落范围文案', () => {
  assert.equal(formatAnnotationParagraphs(0, 0), '第 1 段')
  assert.equal(formatAnnotationParagraphs(2, 4), '第 3–5 段')
  assert.equal(formatAnnotationParagraphs(3, 3), '第 4 段')
  assert.equal(formatAnnotationParagraphs(-1, 2), '')
})

test('annotation-list: 设置页入口 / 颜色筛选 / 跳转卡片接入', () => {
  const settings = read('src/components/sheets/SettingsSheet.vue')
  const sheet = read('src/components/sheets/AnnotationsSheet.vue')
  const core = read('src/core/annotations.js')
  const shelf = read('src/views/ShelfView.vue')
  const css = read('style.css')
  assert.match(settings, /data-action="open-annotations"/)
  assert.match(settings, /笔记与划线/)
  assert.match(settings, /共 ' \+ count \+ ' 条' : '暂无'/)
  assert.match(core, /function currentBookAnnotationGroups\(\)/)
  assert.match(core, /function openAnnotationsSheet\(scope\)/)
  assert.match(sheet, /data-action="annotation-filter"/)
  assert.match(sheet, /aria-label="按颜色筛选"/)
  assert.match(sheet, /class="ann-card" :href="readHash\(g\.bookId, g\.editionId, g\.chapter, g\.paragraph\)"/)
  assert.match(sheet, /这个颜色还没有划线/)
  assert.match(sheet, /aria-pressed="filter === id \? 'true' : 'false'"/)
  assert.match(settings, /openAnnotationsSheet\('book'\)/)
  assert.match(shelf, /openAnnotationsSheet\('all'\)/)
  // 顶栏仍然没有旧笔记入口
  assert.doesNotMatch(settings + sheet + shelf, /note-top-btn|id="mark-top-btn"/)
  assert.match(css, /\.ann-filters\s*\{/)
  assert.match(css, /\.ann-card\s*\{/)
  assert.match(css, /\.ann-dot\s*\{/)
  assert.match(read('sw.js'), /'\.\/lib\/annotation-list\.js'/)
})

test('annotation-list: 按书架 / 版本顺序排序（全书列表）', () => {
  const list = [
    ann({ id: 'b2', bookId: 'b', editionId: 'e1', chapter: 1, paragraph: 0, start: 0, exact: '乙书' }),
    ann({ id: 'a2', bookId: 'a', editionId: 'e2', chapter: 2, paragraph: 0, start: 0, exact: '甲书后版' }),
    ann({ id: 'a1', bookId: 'a', editionId: 'e1', chapter: 5, paragraph: 0, start: 0, exact: '甲书前版' }),
  ]
  const order = { 'a\u0000e1': 0, 'a\u0000e2': 1, 'b\u0000e1': 2 }
  const groups = groupAnnotationsForList(list, { order })
  assert.deepEqual(groups.map((g) => g.exact), ['甲书前版', '甲书后版', '乙书'])
})
