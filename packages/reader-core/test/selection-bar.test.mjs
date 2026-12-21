import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  highlightAllowed, selectionBarState, SELECTION_HINT_INVALID, SELECTION_QUOTE_MAX, HIGHLIGHT_PLAIN_TOAST,
  HIGHLIGHT_COLOR_LABELS, HIGHLIGHT_LAST_COLOR_KEY, HIGHLIGHT_COLOR_NAMES_KEY, HIGHLIGHT_COLOR_NAME_MAX,
  highlightColorLabel, sanitizeHighlightColorName, defaultHighlightColorNames, readHighlightColorNames, writeHighlightColorNames,
} from '../lib/selection-bar.js'
import { HIGHLIGHT_COLORS, normalizeHighlightColor } from '../lib/state.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const CORE = path.resolve(HERE, '..')
const read = (rel) => readFileSync(path.join(CORE, rel), 'utf8')

test('selection-bar: 原文 / 对照可划线，白话不可划线', () => {
  assert.equal(highlightAllowed('original'), true)
  assert.equal(highlightAllowed('parallel'), true)
  assert.equal(highlightAllowed('plain'), false)
  assert.match(HIGHLIGHT_PLAIN_TOAST, /白话/)
})

test('selection-bar: 状态区分未选中、非法选区与合法选区', () => {
  const idle = selectionBarState(null, { selectionPresent: false, inBody: false })
  assert.deepEqual(idle, { kind: 'idle', canAct: false, text: '' })

  const invalid = selectionBarState(null, { selectionPresent: true, inBody: true })
  assert.deepEqual(invalid, { kind: 'invalid', canAct: false, text: SELECTION_HINT_INVALID })

  const outside = selectionBarState(null, { selectionPresent: true, inBody: false })
  assert.equal(outside.kind, 'idle')

  const valid = selectionBarState({ paragraph: 2, start: 4, end: 10, exact: '  贾\n宝玉  ' }, { selectionPresent: true, inBody: true })
  assert.equal(valid.kind, 'valid')
  assert.equal(valid.canAct, true)
  assert.equal(valid.text, '已选：“贾 宝玉”')

  const blank = selectionBarState({ paragraph: 0, start: 0, end: 0, exact: '   ' }, { selectionPresent: true, inBody: true })
  assert.equal(blank.kind, 'invalid')
})

test('selection-bar: 超长选区摘录截断', () => {
  const long = selectionBarState({ exact: '字'.repeat(SELECTION_QUOTE_MAX + 20) })
  assert.equal(long.kind, 'valid')
  assert.ok(long.text.includes('…'))
  assert.ok(!long.text.includes('字'.repeat(SELECTION_QUOTE_MAX + 1)))
})

test('selection-bar: 已移除划线模式与点句划线，改为普通选区 + 原生菜单/底部工具条', () => {
  const selection = read('src/core/selection.js')
  const bar = read('src/components/SelectionBar.vue')
  const annotations = read('src/core/annotations.js')
  const css = read('style.css')
  const allSource = selection + bar + annotations
  assert.doesNotMatch(allSource, /markMode|mark-mode|mark-top-btn|mark-bar|markBar|enterMarkMode|exitMarkMode|handleMarkBodyTap|sentenceRangeAt|tapSentenceSegment/)
  assert.doesNotMatch(css, /mark-mode|mark-top-btn|mark-bar|mark-btn/)
  assert.doesNotMatch(allSource, /data-action="annotations"|note-top-btn/)
  assert.match(css, /\.selection-bar\s*\{/)
  assert.match(css, /\.selection-btn\s*\{/)
  assert.match(bar, /data-action="selection-copy"/)
  assert.match(bar, /data-action="selection-note"/)
  assert.match(bar, /data-action="selection-hl"/)
  assert.match(bar, /class="selection-swatches"/)
  assert.match(selection, /function onSelectionChange\(\) \{\s*scheduleSelectionSync\(70\)/)
  assert.doesNotMatch(selection, /if \(!markMode\) return/)
  // 原生菜单回调入口 + 原生可用时隐藏底部工具条
  assert.match(selection, /window\.__selectionMenuAction = function \(action\)/)
  assert.match(selection, /function initNativeSelectionMenu\(\)/)
  assert.match(selection, /if \(!reader\.ctx \|\| nativeMenuReady \|\| !highlightAllowed\(readerTextMode\(\)\) \|\| !hasSelection\)/)
  assert.match(selection, /selectionMenu\.hasNativeMenu\(\)/)
  // 原生数组 / Service Worker 预缓存
  assert.match(read('sw.js'), /'\.\/lib\/selection-bar\.js'/)
  assert.doesNotMatch(read('sw.js'), /mark-mode\.js/)
})

test('selection-bar: 5 色纯视觉划线色与默认色', () => {
  assert.deepEqual(HIGHLIGHT_COLORS, ['amber', 'rose', 'sage', 'sky', 'lilac'])
  assert.deepEqual(Object.keys(HIGHLIGHT_COLOR_LABELS), HIGHLIGHT_COLORS)
  assert.equal(highlightColorLabel('amber'), '琥珀黄')
  assert.equal(highlightColorLabel('rose'), '珊瑚粉')
  assert.equal(highlightColorLabel('sage'), '鼠尾草绿')
  assert.equal(highlightColorLabel('sky'), '雾蓝')
  assert.equal(highlightColorLabel('lilac'), '藕紫')
  assert.equal(highlightColorLabel('bad'), '琥珀黄')
  assert.equal(normalizeHighlightColor('lilac'), 'lilac')
  assert.equal(HIGHLIGHT_LAST_COLOR_KEY, 'books-zh:highlight-color')
  const css = read('style.css')
  // 纸感淡高亮：纯色半透明，不再使用渐变；带笔记只加细下划线，不加圆点
  assert.match(css, /mark\.user-hl \{[^}]*background: var\(--hl-tint\);/)
  assert.doesNotMatch(css, /mark\.user-hl \{[^}]*linear-gradient/)
  assert.doesNotMatch(css, /mark\.user-hl\.has-note::after/)
  // 5 色映射与纸页摘录（无底色卡片，左侧细线随划线色）
  for (const id of ['rose', 'sage', 'sky', 'lilac']) {
    assert.match(css, new RegExp('mark\\.user-hl\\[data-color="' + id + '"\\]'))
  }
  assert.match(css, /mark\.user-hl\.has-note \{[^}]*box-shadow: inset 0 -1\.5px 0 var\(--hl-line\);/)
  const quote = css.slice(css.indexOf('.note-quote {'), css.indexOf('.note-label {'))
  assert.match(quote, /background: transparent;/)
  assert.match(quote, /border-left: 2px solid var\(--hl-line\);/)
  assert.match(css, /\.hl-color-dot\s*\{/)
  assert.match(css, /\.selection-swatch\s*\{/)
})

test('selection-bar: 划线分类名称可自定义、清洗、持久化与回退默认', () => {
  const storeData = new Map()
  const storage = {
    getItem: (k) => (storeData.has(k) ? storeData.get(k) : null),
    setItem: (k, v) => { storeData.set(k, String(v)) },
  }
  // 默认名称
  assert.deepEqual(readHighlightColorNames(storage), defaultHighlightColorNames())
  assert.equal(highlightColorLabel('amber', null), '琥珀黄')
  assert.equal(highlightColorLabel('bad', null), '琥珀黄')
  // 清洗：折叠空白 / 去首尾 / 截断 / 空值回退
  assert.equal(sanitizeHighlightColorName('  金句   摘录  ', '琥珀黄'), '金句 摘录')
  assert.equal(sanitizeHighlightColorName('', '琥珀黄'), '琥珀黄')
  assert.equal(sanitizeHighlightColorName('   ', '珊瑚粉'), '珊瑚粉')
  assert.equal(sanitizeHighlightColorName('一二三四五六七八九十', '琥珀黄').length, HIGHLIGHT_COLOR_NAME_MAX)
  // 写入 / 读取
  const saved = writeHighlightColorNames(storage, { amber: ' 金句 ', rose: '疑问', sage: '', sky: '素材素材素材素材素材', lilac: '   ' })
  assert.equal(saved.amber, '金句')
  assert.equal(saved.rose, '疑问')
  assert.equal(saved.sage, '鼠尾草绿')
  assert.equal(saved.sky.length, HIGHLIGHT_COLOR_NAME_MAX)
  assert.equal(saved.lilac, '藕紫')
  assert.equal(JSON.parse(storeData.get(HIGHLIGHT_COLOR_NAMES_KEY)).rose, '疑问')
  const read = readHighlightColorNames(storage)
  assert.deepEqual(read, saved)
  assert.equal(highlightColorLabel('amber', read), '金句')
  assert.equal(highlightColorLabel('rose', read), '疑问')
  assert.equal(highlightColorLabel('lilac', read), '藕紫')
  // 损坏 JSON / 非对象回退默认
  storeData.set(HIGHLIGHT_COLOR_NAMES_KEY, '{bad')
  assert.deepEqual(readHighlightColorNames(storage), defaultHighlightColorNames())
  storeData.set(HIGHLIGHT_COLOR_NAMES_KEY, '[]')
  assert.deepEqual(readHighlightColorNames(storage), defaultHighlightColorNames())
})

test('selection-bar: 分类名称接入色点提示 / 列表筛选 / 设置页入口', () => {
  const colors = read('src/core/highlight-colors.js')
  const settings = read('src/components/sheets/SettingsSheet.vue')
  const colorNames = read('src/components/sheets/ColorNamesSheet.vue')
  const shelf = read('src/views/ShelfView.vue')
  const annotationsSheet = read('src/components/sheets/AnnotationsSheet.vue')
  const bar = read('src/components/SelectionBar.vue')
  const hlSheet = read('src/components/sheets/HighlightActionsSheet.vue')
  const noteSheet = read('src/components/sheets/NoteSheet.vue')
  assert.match(colors, /export const highlightColorNames = ref\(readHighlightColorNames\(\)\)/)
  assert.match(colors, /export function colorLabel\(color\)/)
  assert.match(colors, /highlightColorLabel\(color, highlightColorNames\.value\)/)
  assert.match(settings, /data-action="edit-color-names"/)
  assert.match(settings, /划线分类名称/)
  assert.match(colorNames, /data-action="save-color-names"/)
  assert.match(colorNames, /data-action="reset-color-names"/)
  assert.match(colorNames, /saveHighlightColorNames\(picked\)/)
  assert.match(colors, /writeHighlightColorNames\(null, picked\)/)
  assert.match(shelf, /data-action="open-all-annotations"/)
  assert.match(shelf, /shelf-notes-btn/)
  assert.match(annotationsSheet, /全部书籍/)
  // 色点提示文字全部通过响应式 colorLabel() 获取，改名后同步更新
  assert.match(bar, /colorLabel\(c\) \+ '划线'/)
  assert.match(hlSheet, /:aria-label="colorLabel\(id\)"/)
  assert.match(noteSheet, /:aria-label="colorLabel\(id\)"/)
})
