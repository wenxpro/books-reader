import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  markModeAllowed, markBarState, MARK_PLAIN_TOAST, MARK_HINT_IDLE, MARK_HINT_INVALID, MARK_QUOTE_MAX,
} from '../lib/mark-mode.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const CORE = path.resolve(HERE, '..')
const read = (rel) => readFileSync(path.join(CORE, rel), 'utf8')

test('mark-mode: 原文 / 对照可用，白话不可用', () => {
  assert.equal(markModeAllowed('original'), true)
  assert.equal(markModeAllowed('parallel'), true)
  assert.equal(markModeAllowed('plain'), false)
  assert.match(MARK_PLAIN_TOAST, /白话/)
})

test('mark-mode: 模式条状态区分未选中、非法选区与合法选区', () => {
  const idle = markBarState(null, { selectionPresent: false, inBody: false })
  assert.deepEqual(idle, { kind: 'idle', canMark: false, canNote: false, text: MARK_HINT_IDLE })

  // 有选区但跨段 / 不在原文段落内：按钮保持不可用并给出原因
  const invalid = markBarState(null, { selectionPresent: true, inBody: true })
  assert.deepEqual(invalid, { kind: 'invalid', canMark: false, canNote: false, text: MARK_HINT_INVALID })

  // 选区在正文之外（如标题）
  const outside = markBarState(null, { selectionPresent: true, inBody: false })
  assert.equal(outside.kind, 'idle')

  const valid = markBarState({ paragraph: 2, start: 4, end: 10, exact: '  贾\n宝玉  ' }, { selectionPresent: true, inBody: true })
  assert.equal(valid.kind, 'valid')
  assert.equal(valid.canMark, true)
  assert.equal(valid.canNote, true)
  assert.equal(valid.text, '已选：“贾 宝玉”')

  // 空选区快照不启用按钮
  const blank = markBarState({ paragraph: 0, start: 0, end: 0, exact: '   ' }, { selectionPresent: true, inBody: true })
  assert.equal(blank.kind, 'invalid')
})

test('mark-mode: 超长选区摘录截断', () => {
  const long = markBarState({ exact: '字'.repeat(MARK_QUOTE_MAX + 20) })
  assert.equal(long.kind, 'valid')
  assert.ok(long.text.includes('…'))
  assert.ok(!long.text.includes('字'.repeat(MARK_QUOTE_MAX + 1)))
})

test('mark-mode: 旧贴选区浮动条已移除，改为底部模式条 + 顶栏入口', () => {
  const app = read('app.js')
  const css = read('style.css')
  assert.doesNotMatch(app, /selection-bar|selection-btn|updateSelectionBar/)
  assert.doesNotMatch(css, /selection-bar|selection-btn/)
  assert.match(css, /\.mark-bar\s*\{/)
  assert.match(css, /\.mark-top-btn\[aria-pressed="true"\]/)
  // 普通模式不响应选区：onSelectionChange 在非划线模式直接返回
  const block = app.slice(app.indexOf('function onSelectionChange()'), app.indexOf('function addHighlightFromSelection('))
  assert.match(block, /if \(!markMode\) return;/)
  // 划线模式内禁用横滑翻章与方向键翻章
  assert.match(app, /if \(markMode\) return; \/\/ 划线模式内禁用横滑翻章/)
  assert.match(app, /if \(markMode\) return; \/\/ 划线模式内方向键不翻章/)
  // 模式条在打开其它面板时退出、写笔记取消时保留
  assert.match(app, /if \(markMode && kind !== 'note'\) exitMarkMode\(\)/)
  assert.match(app, /if \(markMode && readerCtx\) \{/)
  // Service Worker 预缓存包含新模块
  assert.match(read('sw.js'), /'\.\/lib\/mark-mode\.js'/)
})
