import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { createSelectionMenuController, SELECTION_MENU_PLUGIN } from '../lib/selection-menu.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const CORE = path.resolve(HERE, '..')
const read = (rel) => readFileSync(path.join(CORE, rel), 'utf8')

function fakeNative() {
  const calls = []
  const win = {
    Capacitor: {
      isNativePlatform: () => true,
      isPluginAvailable: (name) => name === SELECTION_MENU_PLUGIN,
      Plugins: {
        [SELECTION_MENU_PLUGIN]: {
          setActive: (opts) => { calls.push(opts.active); return Promise.resolve() },
        },
      },
    },
  }
  return { win, calls }
}

test('selection-menu: 网页环境没有插件时是 no-op', async () => {
  const c = createSelectionMenuController({ win: {} })
  assert.equal(c.isNative, false)
  assert.equal(await c.setActive(true), true)
  assert.equal(c.isActive(), true)
  assert.equal(await c.setActive(false), false)
})

test('selection-menu: 原生插件在创建时复位，进入/退出划线模式各切换一次', async () => {
  const { win, calls } = fakeNative()
  const c = createSelectionMenuController({ win })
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
  const c = createSelectionMenuController({ win })
  assert.equal(await c.setActive(true), true)
  const rejecting = {
    Capacitor: {
      isNativePlatform: () => true,
      isPluginAvailable: () => true,
      Plugins: { [SELECTION_MENU_PLUGIN]: { setActive: () => Promise.reject(new Error('nope')) } },
    },
  }
  const c2 = createSelectionMenuController({ win: rejecting })
  assert.equal(await c2.setActive(true), true)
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
