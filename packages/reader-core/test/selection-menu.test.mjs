import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  createSelectionMenuController, SELECTION_MENU_PLUGIN, SELECTION_MENU_PREF_KEY,
} from '../lib/selection-menu.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const CORE = path.resolve(HERE, '..')
const read = (rel) => readFileSync(path.join(CORE, rel), 'utf8')

function fakeNative(extra = {}) {
  const calls = []
  const plugin = {
    setActive: (opts) => { calls.push(opts.active); return Promise.resolve() },
  }
  if (extra.getStatus) plugin.getStatus = extra.getStatus
  const win = {
    Capacitor: {
      isNativePlatform: () => true,
      isPluginAvailable: (name) => name === SELECTION_MENU_PLUGIN,
      Plugins: { [SELECTION_MENU_PLUGIN]: plugin },
    },
  }
  return { win, calls }
}

function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)) },
  }
}

test('selection-menu: 网页环境没有插件时是 no-op', async () => {
  const c = createSelectionMenuController({ win: {}, storage: fakeStorage() })
  assert.equal(c.isNative, false)
  assert.equal(c.isEnabled(), true)
  assert.equal(await c.setActive(true), true)
  assert.equal(c.isActive(), true)
  assert.equal(await c.setActive(false), false)
  assert.equal(await c.getStatus(), null)
})

test('selection-menu: 原生插件在创建时复位，进入/退出划线模式各切换一次', async () => {
  const { win, calls } = fakeNative()
  const c = createSelectionMenuController({ win, storage: fakeStorage() })
  assert.equal(c.isNative, true)
  assert.deepEqual(calls, [false], '页面加载先复位原生开关')

  await c.setActive(true)
  await c.setActive(true) // 去重
  assert.deepEqual(calls, [false, true])

  await c.setActive(false)
  assert.deepEqual(calls, [false, true, false])
})

test('selection-menu: 插件报错不影响阅读流程', async () => {
  const win = {
    Capacitor: {
      isNativePlatform: () => true,
      isPluginAvailable: () => true,
      Plugins: { [SELECTION_MENU_PLUGIN]: { setActive: () => { throw new Error('boom') } } },
    },
  }
  const c = createSelectionMenuController({ win, storage: fakeStorage() })
  assert.equal(await c.setActive(true), true)
  const rejecting = {
    Capacitor: {
      isNativePlatform: () => true,
      isPluginAvailable: () => true,
      Plugins: { [SELECTION_MENU_PLUGIN]: { setActive: () => Promise.reject(new Error('nope')) } },
    },
  }
  const c2 = createSelectionMenuController({ win: rejecting, storage: fakeStorage() })
  assert.equal(await c2.setActive(true), true)
})

test('selection-menu: 用户关闭开关后不开启原生屏蔽，重新打开且仍在划线模式时补发', async () => {
  const storage = fakeStorage()
  const { win, calls } = fakeNative()
  const c = createSelectionMenuController({ win, storage })
  assert.equal(c.isEnabled(), true)

  await c.setActive(true)
  assert.deepEqual(calls, [false, true])

  // 划线中途关闭开关：立即让原生恢复系统菜单
  c.setEnabled(false)
  assert.equal(storage.map.get(SELECTION_MENU_PREF_KEY), 'off')
  assert.deepEqual(calls, [false, true, false])

  // 退出再进入划线模式：开关关闭，不发送
  await c.setActive(false)
  await c.setActive(true)
  assert.deepEqual(calls, [false, true, false])

  // 重新打开开关：此时仍希望处于开启态，补发 true
  c.setEnabled(true)
  assert.equal(storage.map.get(SELECTION_MENU_PREF_KEY), 'on')
  assert.deepEqual(calls, [false, true, false, true])
})

test('selection-menu: 记住关闭偏好，下次加载不发送 true', async () => {
  const storage = fakeStorage({ [SELECTION_MENU_PREF_KEY]: 'off' })
  const { win, calls } = fakeNative()
  const c = createSelectionMenuController({ win, storage })
  assert.equal(c.isEnabled(), false)
  await c.setActive(true)
  assert.deepEqual(calls, [false], '加载复位后不再开启')
  assert.deepEqual(calls, [false])
})

test('selection-menu: getStatus 透传原生自检结果，异常/缺失返回 null', async () => {
  const status = { installed: true, editMenu: true, presentEditMenu: true, canPerformAction: true, active: false }
  const ok = createSelectionMenuController({ win: fakeNative({ getStatus: () => Promise.resolve(status) }).win, storage: fakeStorage() })
  assert.deepEqual(await ok.getStatus(), status)

  const rejected = createSelectionMenuController({ win: fakeNative({ getStatus: () => Promise.reject(new Error('no')) }).win, storage: fakeStorage() })
  assert.equal(await rejected.getStatus(), null)

  const throwing = createSelectionMenuController({ win: fakeNative({ getStatus: () => { throw new Error('bad') } }).win, storage: fakeStorage() })
  assert.equal(await throwing.getStatus(), null)

  const legacy = createSelectionMenuController({ win: fakeNative().win, storage: fakeStorage() })
  assert.equal(await legacy.getStatus(), null)
})

test('selection-menu: 划线模式进入/退出时切换原生菜单，普通阅读不动', () => {
  const app = read('app.js')
  assert.match(app, /createSelectionMenuController\(\)/)
  const enter = app.slice(app.indexOf('function enterMarkMode()'), app.indexOf('function exitMarkMode()'))
  const exit = app.slice(app.indexOf('function exitMarkMode()'), app.indexOf('function updateMarkBarFromSelection()'))
  assert.match(enter, /selectionMenu\.setActive\(true\)/)
  assert.match(exit, /selectionMenu\.setActive\(false\)/)
  // 普通阅读的选区处理直接返回，不会开启原生屏蔽
  const onSel = app.slice(app.indexOf('function onSelectionChange()'), app.indexOf('function addHighlightFromSelection('))
  assert.match(onSel, /if \(!markMode\) return;/)
  assert.doesNotMatch(onSel, /selectionMenu/)
  assert.match(read('sw.js'), /'\.\/lib\/selection-menu\.js'/)
})

test('selection-menu: 划线模式补齐复制、撤销与重复区间查看', () => {
  const app = read('app.js')
  // 底栏四个按钮：退出 / 复制 / 写笔记 / 划线
  assert.match(app, /data-action="mark-copy" disabled>复制<\/button>/)
  const bar = app.slice(app.indexOf("data-action=\"mark-exit\""), app.indexOf('document.body.appendChild(markBarEl)'))
  assert.match(bar, /data-action="mark-copy"/)
  assert.match(bar, /data-action="hl-note"/)
  assert.match(bar, /data-action="hl-only"/)
  // 复制不退出划线模式，使用统一剪贴板辅助函数
  const copyHandler = app.slice(app.indexOf("if (action === 'mark-copy')"), app.indexOf("if (action === 'open-note')"))
  assert.match(copyHandler, /copyTextToClipboard\(/)
  assert.doesNotMatch(copyHandler, /exitMarkMode/)
  // 划线保存后 toast 可撤销（底栏「划线」与点句子共用 completeHighlightForSelection）
  const hlHandler = app.slice(app.indexOf("if (action === 'hl-only')"), app.indexOf("if (action === 'hl-note')"))
  assert.match(hlHandler, /completeHighlightForSelection\(pendingSelection\)/)
  const complete = app.slice(app.indexOf('function completeHighlightForSelection('), app.indexOf('function caretPointFromTap('))
  assert.match(complete, /已划线 · 点此撤销/)
  assert.match(complete, /undoNewAnnotation\(a\.id\)/)
  // 重复区间 toast 可打开已有笔记
  assert.match(complete, /这段文字已经划线 · 点此查看/)
  assert.match(complete, /openNoteSheet\(null, existing\.id\)/)
  // 写笔记新建时也可撤销；编辑已有笔记不撤销
  const save = app.slice(app.indexOf('function saveNoteFromSheet()'), app.indexOf('function removeAnnotationAndRefresh('))
  assert.match(save, /createdNew = !findAnnotationAtSelection\(editor\.selection\)/)
  assert.match(save, /笔记已保存 · 点此撤销/)
  assert.match(save, /undoNewAnnotation\(saved\.id\)/)
  assert.match(app, /function undoNewAnnotation\(id\)/)
  // 跨段划线：整组更新笔记 / 整组删除
  assert.match(save, /groupAnnotationsFor\(existing\)\.forEach/)
  const noteOpen = app.slice(app.indexOf('function openNoteSheet('), app.indexOf('function saveNoteFromSheet('))
  assert.match(noteOpen, /group\.map\(function \(a\) \{ return a\.exact; \}\)\.join\('\\n'\)/)
  const remove = app.slice(app.indexOf('function removeAnnotationAndRefresh('), app.indexOf('function bookmarkParagraphs('))
  assert.match(remove, /removeAnnotationGroup\(app\.state, id\)/)
})

test('selection-menu: 设置页可关闭原生屏蔽并显示自检状态', () => {
  const app = read('app.js')
  assert.match(app, /selectionMenu\.isNative\s*\n?\s*\? '<div class="settings-group/)
  assert.match(app, /seg\('set-selection-menu', 'on', '屏蔽', selectionMenu\.isEnabled\(\)\)/)
  assert.match(app, /seg\('set-selection-menu', 'off', '保留', !selectionMenu\.isEnabled\(\)\)/)
  assert.match(app, /id="selection-menu-status"/)
  assert.match(app, /refreshSelectionMenuStatus\(\)/)
  assert.match(app, /\['set-selection-menu', selectionMenu\.isEnabled\(\) \? 'on' : 'off'\]/)
  const handler = app.slice(app.indexOf("if (action === 'set-selection-menu')"), app.indexOf("if (action === 'toggle-read')"))
  assert.match(handler, /selectionMenu\.setEnabled\(on\)/)
  assert.match(handler, /refreshSelectionMenuStatus\(\)/)
  assert.match(read('style.css'), /\.setting-hint\s*\{/)
})
