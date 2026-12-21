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
  const app = read('app.js')
  // 原生菜单动作入口
  assert.match(app, /window\.__selectionMenuAction = function \(action\)/)
  assert.match(app, /triggerHighlightSelection\(sel, lastHighlightColor\)/)
  assert.match(app, /triggerNoteForSelection\(sel\)/)
  // 底部工具条（Web / 原生不可用兜底）：5 个颜色点 + 复制 / 写笔记
  assert.match(app, /data-action="selection-copy" disabled>复制<\/button>/)
  assert.match(app, /data-action="selection-note" disabled>写笔记<\/button>/)
  assert.match(app, /class="selection-swatch" data-action="selection-hl"/)
  assert.match(app, /class="selection-swatches"/)
  const copyHandler = app.slice(app.indexOf("if (action === 'selection-copy')"), app.indexOf("if (action === 'selection-note')"))
  assert.match(copyHandler, /copyTextToClipboard\(/)
  assert.doesNotMatch(copyHandler, /clearSelectionState/)
  const hlHandler = app.slice(app.indexOf("if (action === 'selection-hl')"), app.indexOf("if (action === 'open-note')"))
  assert.match(hlHandler, /triggerHighlightSelection\(pendingSelection, actionEl\.getAttribute\('data-color'\)/)
  // 点已有高亮 → 操作面板（写笔记 / 复制 / 删除）
  assert.match(app, /function openHighlightActionsSheet\(annotationId\)/)
  assert.match(app, /data-action="hl-edit-note"/)
  assert.match(app, /data-action="hl-copy"/)
  assert.match(app, /data-action="hl-delete"/)
  const openNoteHandler = app.slice(app.indexOf("if (action === 'open-note')"), app.indexOf("if (action === 'hl-edit-note')"))
  assert.match(openNoteHandler, /openHighlightActionsSheet\(id\)/)
  // 划线保存后可撤销；重复区间点此查看（打开已有划线操作面板）
  const trigger = app.slice(app.indexOf('function triggerHighlightSelection(sel, color)'), app.indexOf('function triggerNoteForSelection(sel)'))
  assert.match(trigger, /已划线 · 点此撤销/)
  assert.match(trigger, /undoNewAnnotation\(a\.id\)/)
  assert.match(trigger, /这段文字已经划线 · 点此查看/)
  assert.match(trigger, /openHighlightActionsSheet\(existing\.id\)/)
  // 写笔记新建时也可撤销；跨段整组同步 / 删除 / 备份
  const save = app.slice(app.indexOf('function saveNoteFromSheet()'), app.indexOf('function removeAnnotationAndRefresh('))
  assert.match(save, /createdNew = !findAnnotationAtSelection\(editor\.selection\)/)
  assert.match(save, /笔记已保存 · 点此撤销/)
  assert.match(save, /undoNewAnnotation\(saved\.id\)/)
  assert.match(save, /groupAnnotationsFor\(existing\)\.forEach/)
  const remove = app.slice(app.indexOf('function removeAnnotationAndRefresh('), app.indexOf('function bookmarkParagraphs('))
  assert.match(remove, /removeAnnotationGroup\(app\.state, id\)/)
  // 换色：操作面板色点 + 整组同步 + 记住上次颜色
  assert.match(app, /function recolorAnnotation\(annotationId, color\)/)
  assert.match(app, /data-action="hl-color"/)
  assert.match(app, /class="hl-color-dot"/)
  assert.match(app, /setAnnotationColor\(app\.state, a\.id, value\)/)
  assert.match(app, /rememberHighlightColor\(value\)/)
  assert.match(app, /HIGHLIGHT_LAST_COLOR_KEY/)
  assert.match(app, /data-color="' \+ esc\(normalizeHighlightColor\(hl\.color\)\)/)
  // 写笔记 / 编辑笔记面板里也能选色（新建等保存生效，编辑已有划线立即整组换色）
  assert.match(app, /function noteSheetHtml\(quote, note, locationLabel, isExisting, color\)/)
  assert.match(app, /data-action="note-color"/)
  const noteColorHandler = app.slice(app.indexOf("if (action === 'note-color')"), app.indexOf("if (action === 'hl-color')"))
  assert.match(noteColorHandler, /noteEditorState\.color = color/)
  assert.match(noteColorHandler, /recolorAnnotation\(noteEditorState\.annotationId, color\)/)
  assert.match(app, /normalizeHighlightColor\(editor\.color \|\| lastHighlightColor\)/)
  // 删除划线可撤销：整组记录快照恢复
  assert.match(app, /function restoreDeletedAnnotations\(records\)/)
  assert.match(app, /已删除整组划线 · 点此撤销/)
  assert.match(app, /已删除划线 · 点此撤销/)
  assert.match(app, /已恢复整组划线/)
  assert.match(app, /已恢复划线/)
  const removeFn = app.slice(app.indexOf('function removeAnnotationAndRefresh('), app.indexOf('// ---------- 书签 / 备份与恢复'))
  assert.match(removeFn, /showToast\(group\.length > 1 \? '已删除整组划线 · 点此撤销' : '已删除划线 · 点此撤销'/)
  assert.match(removeFn, /restoreDeletedAnnotations\(group\)/)
  // 原生选区菜单设置行已移除，页面不再有划线模式入口
  assert.doesNotMatch(app, /set-selection-menu|selection-menu-status|selectionMenu\.setActive|selectionMenu\.setEnabled/)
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
