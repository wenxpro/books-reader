import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { createSelectionMenuController, SELECTION_MENU_PLUGIN } from '../lib/selection-menu.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const CORE = path.resolve(HERE, '..')
const read = (rel) => readFileSync(path.join(CORE, rel), 'utf8')

function fakeNative(extra = {}) {
  const calls = []
  const plugin = {
    getStatus: extra.getStatus || (() => Promise.resolve({ installed: true })),
    setActionsEnabled: extra.setActionsEnabled || ((opts) => { calls.push(opts.enabled); return Promise.resolve() }),
  }
  if (extra.noSetEnabled) delete plugin.setActionsEnabled
  const win = {
    Capacitor: {
      isNativePlatform: () => true,
      isPluginAvailable: (name) => name === SELECTION_MENU_PLUGIN,
      Plugins: { [SELECTION_MENU_PLUGIN]: plugin },
    },
  }
  return { win, calls }
}

test('selection-menu: 网页环境没有插件时全部无效', async () => {
  const c = createSelectionMenuController({ win: {} })
  assert.equal(c.isNative, false)
  assert.equal(await c.getStatus(), null)
  assert.equal(await c.hasNativeMenu(), false)
  assert.equal(await c.setActionsEnabled(true), true)
})

test('selection-menu: 原生插件安装成功时 hasNativeMenu=true，并透传状态', async () => {
  const status = { installed: true, actionsEnabled: true }
  const { win, calls } = fakeNative({ getStatus: () => Promise.resolve(status) })
  const c = createSelectionMenuController({ win })
  assert.equal(c.isNative, true)
  assert.deepEqual(await c.getStatus(), status)
  assert.equal(await c.hasNativeMenu(), true)
  await c.setActionsEnabled(false)
  await c.setActionsEnabled(true)
  assert.deepEqual(calls, [false, true])
})

test('selection-menu: 安装失败 / 异常 / 旧版插件时 hasNativeMenu=false 并回退工具条', async () => {
  const failed = createSelectionMenuController({ win: fakeNative({ getStatus: () => Promise.resolve({ installed: false, error: '系统选区菜单方法未找到' }) }).win })
  assert.equal(await failed.hasNativeMenu(), false)
  assert.equal((await failed.getStatus()).installed, false)

  const rejected = createSelectionMenuController({ win: fakeNative({ getStatus: () => Promise.reject(new Error('no')) }).win })
  assert.equal(await rejected.getStatus(), null)
  assert.equal(await rejected.hasNativeMenu(), false)

  const throwing = createSelectionMenuController({ win: fakeNative({ getStatus: () => { throw new Error('bad') } }).win })
  assert.equal(await throwing.hasNativeMenu(), false)

  // 旧版插件没有 getStatus / setActionsEnabled：不报错，走兜底
  const legacyWin = {
    Capacitor: {
      isNativePlatform: () => true,
      isPluginAvailable: () => true,
      Plugins: { [SELECTION_MENU_PLUGIN]: {} },
    },
  }
  const legacy = createSelectionMenuController({ win: legacyWin })
  assert.equal(await legacy.hasNativeMenu(), false)
  assert.equal(await legacy.setActionsEnabled(false), false)
})

test('selection-menu: 原生插件返回无 installed 字段时按未安装处理', async () => {
  const c = createSelectionMenuController({ win: fakeNative({ getStatus: () => Promise.resolve({}) }).win })
  assert.equal(await c.hasNativeMenu(), false)
})

test('selection-menu: 原生菜单动作 / 底部工具条 / 已有划线操作面板接入', () => {
  const selection = read('src/core/selection.js')
  const annotations = read('src/core/annotations.js')
  const bar = read('src/components/SelectionBar.vue')
  const hlSheet = read('src/components/sheets/HighlightActionsSheet.vue')
  const noteSheet = read('src/components/sheets/NoteSheet.vue')
  const all = selection + annotations + bar + hlSheet + noteSheet
  // 原生菜单动作入口
  assert.match(selection, /window\.__selectionMenuAction = function \(action\)/)
  assert.match(selection, /triggerHighlightSelection\(sel, lastHighlightColor\.value, clearSelectionState\)/)
  assert.match(selection, /openNoteSheet\(sel, null\)/)
  // 底部工具条（Web / 原生不可用兜底）：5 个颜色点 + 复制 / 写笔记
  assert.match(bar, /data-action="selection-copy"/)
  assert.match(bar, />复制<\/button>/)
  assert.match(bar, /data-action="selection-note"/)
  assert.match(bar, />写笔记<\/button>/)
  assert.match(bar, /class="selection-swatch" data-action="selection-hl"/)
  assert.match(bar, /class="selection-swatches"/)
  assert.match(selection, /export function copyPendingSelection\(\) \{[\s\S]*?copyTextToClipboard\([\s\S]*?\n\}/)
  const copyFn = selection.slice(selection.indexOf('export function copyPendingSelection()'), selection.indexOf('export function notePendingSelection()'))
  assert.doesNotMatch(copyFn, /clearSelectionState/)
  const hlFn = selection.slice(selection.indexOf('export function highlightPendingSelection('), selection.indexOf('// ---------- 原生系统选区菜单回调入口'))
  assert.match(hlFn, /triggerHighlightSelection\(pendingSelection, color \|\| lastHighlightColor\.value, clearSelectionState\)/)
  // 点已有高亮 → 操作面板（写笔记 / 复制 / 删除）
  assert.match(annotations, /export function openHighlightActionsSheet\(annotationId\)/)
  assert.match(hlSheet, /data-action="hl-edit-note"/)
  assert.match(hlSheet, /data-action="hl-copy"/)
  assert.match(hlSheet, /data-action="hl-delete"/)
  assert.match(hlSheet, /openNoteSheet\(null, annotationId\)/)
  // 划线保存后可撤销；重复区间点此查看（打开已有划线操作面板）
  const trigger = annotations.slice(annotations.indexOf('export function triggerHighlightSelection('), annotations.indexOf('// 换色：'))
  assert.match(trigger, /已划线 · 点此撤销/)
  assert.match(trigger, /undoNewAnnotation\(a\.id\)/)
  assert.match(trigger, /这段文字已经划线 · 点此查看/)
  assert.match(trigger, /openHighlightActionsSheet\(existing\.id\)/)
  // 写笔记新建时也可撤销；跨段整组同步 / 删除 / 备份
  const save = annotations.slice(annotations.indexOf('export function saveNoteFromSheet('), annotations.indexOf('// 删除划线后可在 toast 里撤销'))
  assert.match(save, /createdNew = !findAnnotationAtSelection\(editor\.selection\)/)
  assert.match(save, /笔记已保存 · 点此撤销/)
  assert.match(save, /undoNewAnnotation\(saved\.id\)/)
  assert.match(save, /groupAnnotationsFor\(existing\)\.forEach/)
  const remove = annotations.slice(annotations.indexOf('export function removeAnnotationAndRefresh('), annotations.indexOf('// 关闭笔记面板后重置编辑状态'))
  assert.match(remove, /removeAnnotationGroup\(app\.state, id\)/)
  // 换色：操作面板色点 + 整组同步 + 记住上次颜色
  assert.match(annotations, /export function recolorAnnotation\(annotationId, color\)/)
  assert.match(hlSheet, /data-action="hl-color"/)
  assert.match(hlSheet, /class="hl-color-dot"/)
  assert.match(annotations, /setAnnotationColor\(app\.state, a\.id, value\)/)
  assert.match(annotations, /rememberHighlightColor\(value\)/)
  assert.match(read('src/core/highlight-colors.js'), /HIGHLIGHT_LAST_COLOR_KEY/)
  assert.match(read('lib/chapter-render.js'), /data-color="' \+ escHtml\(normalizeHighlightColor\(hl\.color\)\)/)
  // 写笔记 / 编辑笔记面板里也能选色（新建等保存生效，编辑已有划线立即整组换色）
  assert.match(noteSheet, /data-action="note-color"/)
  assert.match(annotations, /export function pickNoteColor\(color\)/)
  const pick = annotations.slice(annotations.indexOf('export function pickNoteColor('), annotations.indexOf('export function saveNoteFromSheet('))
  assert.match(pick, /if \(noteEditor\.annotationId\) recolorAnnotation\(noteEditor\.annotationId, value\)/)
  assert.match(annotations, /normalizeHighlightColor\(editor\.color \|\| lastHighlightColor\.value\)/)
  // 删除划线可撤销：整组记录快照恢复
  assert.match(annotations, /export function restoreDeletedAnnotations\(records\)/)
  assert.match(annotations, /已删除整组划线 · 点此撤销/)
  assert.match(annotations, /已删除划线 · 点此撤销/)
  assert.match(annotations, /已恢复整组划线/)
  assert.match(annotations, /已恢复划线/)
  assert.match(remove, /showToast\(group\.length > 1 \? '已删除整组划线 · 点此撤销' : '已删除划线 · 点此撤销'/)
  assert.match(remove, /restoreDeletedAnnotations\(group\)/)
  // 原生选区菜单设置行已移除，页面不再有划线模式入口
  assert.doesNotMatch(all, /set-selection-menu|selection-menu-status|selectionMenu\.setActive|selectionMenu\.setEnabled/)
  assert.doesNotMatch(all, /markMode|enterMarkMode|exitMarkMode/)
})

test('selection-menu: 原生插件只增强菜单，不再屏蔽系统项', () => {
  const swift = read('../../apps/mobile/ios/App/App/SelectionMenuPlugin.swift')
  assert.match(swift, /UIAction\(title: "划线"/)
  assert.match(swift, /UIAction\(title: "写笔记"/)
  assert.match(swift, /custom \+ existing/)
  assert.match(swift, /__selectionMenuAction/)
  assert.match(swift, /isEditableContext/)
  // iOS 26+ 走 UIMenuBuilder 入口；不能只挂旧版 UIEditMenuInteraction 委托方法
  assert.match(swift, /buildMenuForWebViewWithBuilder:/)
  assert.match(swift, /as\? UIMenuBuilder/)
  assert.match(swift, /UIMenu\(title: "", options: \[\.displayInline\], children: custom\)/)
  assert.match(swift, /insertChild\(inline, atStartOfMenu: \.root\)/)
  assert.doesNotMatch(swift, /return UIMenu\(title: "", children: \[\]\)/)
  assert.doesNotMatch(swift, /presentEditMenuWithConfiguration/)
  assert.doesNotMatch(swift, /canPerformAction\(_:withSender:\)/)
  const main = read('../../apps/mobile/ios/App/App/MainViewController.swift')
  assert.match(main, /SelectionMenuSuppressor\.installIfNeeded\(\)/)
})
