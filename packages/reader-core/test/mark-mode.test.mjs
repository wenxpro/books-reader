import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  markModeAllowed, markBarState, sentenceRanges, sentenceRangeAt,
  MARK_PLAIN_TOAST, MARK_HINT_IDLE, MARK_HINT_INVALID, MARK_QUOTE_MAX,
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

  // 有选区但不在可划线原文段落内：按钮保持不可用并给出原因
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

test('mark-mode: 点句子划线的句子切分（含后引号、连续终止符、换行与首尾空白）', () => {
  assert.deepEqual(sentenceRanges('你好。世界！'), [{ start: 0, end: 3 }, { start: 3, end: 6 }])
  // 后引号归入本句
  assert.deepEqual(sentenceRanges('道：“你好。”他说。'), [{ start: 0, end: 7 }, { start: 7, end: 10 }])
  // 连续终止符（…… / ？！）算同一句结尾
  assert.deepEqual(sentenceRanges('真的吗？！好吧……结束'), [
    { start: 0, end: 5 }, { start: 5, end: 9 }, { start: 9, end: 11 },
  ])
  // 换行是句子边界，首尾空白不进入区间
  assert.deepEqual(sentenceRanges('  第一行。\n\n第二行。  '), [{ start: 2, end: 6 }, { start: 8, end: 12 }])
  // 无终止符的整段
  assert.deepEqual(sentenceRanges('没有标点的一段'), [{ start: 0, end: 7 }])
  assert.deepEqual(sentenceRanges('   \n '), [])
  // 行内夹批【…。】里的标点不拆句
  const withNote = '说起根由虽近荒唐，【甲戌侧批：自站地步。自首荒唐，妙！】细按则深有趣味。下一句。'
  const ranges = sentenceRanges(withNote)
  assert.equal(ranges.length, 2)
  assert.equal(withNote.slice(ranges[0].start, ranges[0].end), '说起根由虽近荒唐，【甲戌侧批：自站地步。自首荒唐，妙！】细按则深有趣味。')
  assert.equal(withNote.slice(ranges[1].start, ranges[1].end), '下一句。')
})

test('mark-mode: 点击字符下标落到对应句子（句末取前一句，空白间隙取最近）', () => {
  const text = '第一句。第二句。第三句。'
  assert.deepEqual(sentenceRangeAt(text, 0), { start: 0, end: 4 })
  assert.deepEqual(sentenceRangeAt(text, 2), { start: 0, end: 4 })
  assert.deepEqual(sentenceRangeAt(text, 4), { start: 4, end: 8 })
  assert.deepEqual(sentenceRangeAt(text, 8), { start: 8, end: 12 })
  assert.deepEqual(sentenceRangeAt(text, text.length), { start: 8, end: 12 })
  assert.equal(sentenceRangeAt('   ', 0), null)
  // 句末后跟换行：点在换行处归前一句
  const nl = '第一句。\n第二句。'
  assert.deepEqual(sentenceRangeAt(nl, 4), { start: 0, end: 4 })
  assert.deepEqual(sentenceRangeAt(nl, 5), { start: 5, end: 9 })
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
  // 顶栏旧的「笔记与划线」列表入口已移除
  assert.doesNotMatch(app, /note-top-btn|data-action="annotations"/)
  // 划线模式内点句子直接划线；跨段选区按段落拆成多条并用 groupId 关联
  assert.match(app, /function handleMarkBodyTap\(e\)/)
  assert.match(app, /sentenceRangeAt\(raw, offset\)/)
  assert.match(app, /if \(markMode && handleMarkBodyTap\(e\)\)/)
  assert.match(app, /function selectionSegments\(sel\)/)
  assert.match(app, /if \(startInfo\.paragraph > endInfo\.paragraph\) return null/)
  assert.match(app, /groupId: groupId/)
  assert.match(app, /removeAnnotationGroup\(app\.state, id\)/)
  // Service Worker 预缓存包含新模块
  assert.match(read('sw.js'), /'\.\/lib\/mark-mode\.js'/)
})
