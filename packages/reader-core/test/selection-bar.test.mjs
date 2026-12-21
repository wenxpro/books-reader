import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  highlightAllowed, selectionBarState, SELECTION_HINT_INVALID, SELECTION_QUOTE_MAX, HIGHLIGHT_PLAIN_TOAST,
  HIGHLIGHT_COLOR_LABELS, HIGHLIGHT_LAST_COLOR_KEY, highlightColorLabel,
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
  const app = read('app.js')
  const css = read('style.css')
  assert.doesNotMatch(app, /markMode|mark-mode|mark-top-btn|mark-bar|markBar|enterMarkMode|exitMarkMode|handleMarkBodyTap|sentenceRangeAt|tapSentenceSegment/)
  assert.doesNotMatch(css, /mark-mode|mark-top-btn|mark-bar|mark-btn/)
  assert.doesNotMatch(app, /data-action="annotations"|note-top-btn/)
  assert.match(css, /\.selection-bar\s*\{/)
  assert.match(css, /\.selection-btn\s*\{/)
  assert.match(app, /function ensureSelectionBar\(\)/)
  assert.match(app, /data-action="selection-copy"/)
  assert.match(app, /data-action="selection-note"/)
  assert.match(app, /data-action="selection-hl"/)
  // 普通阅读任意选区都监听：原生菜单动作 / Web 工具条
  const onSel = app.slice(app.indexOf('function onSelectionChange()'), app.indexOf('function findAnnotationForSegment('))
  assert.match(onSel, /scheduleSelectionSync\(70\)/)
  assert.doesNotMatch(onSel, /if \(!markMode\) return/)
  // 原生菜单回调入口 + 原生可用时隐藏底部工具条
  assert.match(app, /window\.__selectionMenuAction = function \(action\)/)
  assert.match(app, /function initNativeSelectionMenu\(\)/)
  assert.match(app, /if \(!readerCtx \|\| nativeMenuReady \|\| !highlightAllowed\(readerTextMode\(\)\) \|\| !hasSelection\)/)
  assert.match(app, /selectionMenu\.hasNativeMenu\(\)/)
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
