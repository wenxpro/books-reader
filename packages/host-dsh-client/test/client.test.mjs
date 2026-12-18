import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { EMBED_PROTOCOL, CONTRACT } from '../../host-contract/index.js'

const here = dirname(fileURLToPath(import.meta.url))
const src = readFileSync(join(here, '..', 'lib', 'client.js'), 'utf8')
const pkg = JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf8'))

function makeReact(overrides = {}) {
  return {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useEffect: () => {},
    useLayoutEffect: () => {},
    useRef: (initial) => ({ current: initial ?? null }),
    ...overrides,
  }
}

function loadBundle(react = makeReact()) {
  const registrations = []
  globalThis.window = { __ModuleLoader__: { load: (record) => registrations.push(record) }, location: { origin: 'http://host.local' } }
  globalThis.document = {
    querySelector: () => null,
    createElement: () => ({ dataset: {}, textContent: '' }),
    head: { appendChild: () => {} },
  }
  const fakeRequire = (name) => {
    if (name === 'react') return react
    throw new Error(`require("${name}") is not a platform seed module`)
  }
  new Function('window', 'require', src)(globalThis.window, fakeRequire)
  assert.equal(registrations.length, 1)
  return { reg: registrations[0], exp: registrations[0].factory(fakeRequire) }
}

function applyWith(exp) {
  const registered = []
  const dicts = []
  const effects = []
  const scope = {
    slots: {
      inject(_name, fn) { fn() },
      register(def, component) { registered.push({ def, component }); return () => {} },
    },
    configForms: { get: () => ({ set: async () => true }) },
    uiWorkspace: { pickDirectory: async () => null },
  }
  let currentLocale = 'zh'
  const ctx = {
    locale: {
      bind: () => (key) => (exp.messages[currentLocale] || exp.messages.zh)[key] ?? key,
      register: (ns, messages) => { dicts.push({ ns, messages }); return () => {} },
      getSnapshot: () => ({ active: currentLocale }),
    },
    effect: (fn) => { effects.push(fn()) },
    inject: (_deps, cb) => cb(scope),
  }
  exp.apply(ctx)
  return { registered, dicts, effects, setLocale: (l) => { currentLocale = l } }
}

function flattenText(node) {
  if (node == null || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(flattenText).join(' ')
  if (typeof node === 'object' && node.children) return flattenText(node.children)
  return ''
}

function collect(node, predicate, out = []) {
  if (node == null || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const child of node) collect(child, predicate, out)
    return out
  }
  if (predicate(node)) out.push(node)
  if (node.children) collect(node.children, predicate, out)
  return out
}

function readySource(exp, overrides = {}) {
  const source = exp.createSourceStore({ fetch: async () => ({ ok: false, status: 0 }) })
  source.setState({
    loading: false,
    error: '',
    revision: 0,
    info: { configured: true, valid: true, booksDir: '/tmp/books-zh', reason: null },
    ...overrides,
  })
  return source
}

test('bundle 契约：id 等于包名，只用 react，导出 apply/inject/messages', () => {
  const { reg, exp } = loadBundle()
  assert.equal(reg.id, pkg.name)
  assert.equal(reg.id, '@wenxpro/dsh-books-reader-client')
  assert.equal(typeof exp.apply, 'function')
  assert.deepEqual(exp.inject, ['slots', 'locale'])
  assert.equal(exp.messages.zh.nav, '书房')
  assert.equal(exp.messages.en.nav, 'Books')
  assert.equal(typeof exp.BooksIcon, 'function')
  assert.equal(typeof exp.PanelPlaceholder, 'function')
  assert.equal(typeof exp.BooksViewport, 'function')
  assert.equal(typeof exp.BooksSourceConfig, 'function')
  assert.equal(typeof exp.SourcePanel, 'function')
  assert.equal(typeof exp.createSourceStore, 'function')
  assert.equal(typeof exp.HOST_PROTOCOL, 'object')
  assert.equal(typeof exp.refreshReaderFrame, 'function')
})

test('apply 注册四处槽位：main、sidebar.panellist、shell.overlay、plugins.row.config', () => {
  const { exp } = loadBundle()
  const { registered, dicts, effects, setLocale } = applyWith(exp)

  assert.equal(dicts.length, 1)
  assert.equal(dicts[0].ns, 'books-reader-client')
  assert.equal(dicts[0].messages.zh.nav, '书房')
  assert.equal(effects.length, 1)
  assert.equal(typeof effects[0], 'function')
  effects[0]()

  const main = registered.find((r) => r.def.name === 'main')
  assert.ok(main, 'missing main registration')
  assert.equal(main.def.key, 'books-reader')
  assert.equal(main.component, exp.PanelPlaceholder)
  assert.equal(typeof main.def.inject().viewport.get, 'function')

  const panel = registered.find((r) => r.def.name === 'sidebar.panellist')
  assert.ok(panel, 'missing sidebar.panellist registration')
  assert.equal(panel.def.id, 'books-reader')
  assert.equal(panel.def.order, 36)
  assert.equal(panel.def.locale, 'books-reader-client')
  assert.equal(panel.component, exp.BooksIcon)
  assert.equal(panel.def.label(), '书房')
  setLocale('en')
  assert.equal(panel.def.label(), 'Books')
  setLocale('zh')

  const overlay = registered.find((r) => r.def.name === 'shell.overlay')
  assert.ok(overlay, 'missing shell.overlay registration')
  assert.equal(overlay.def.id, 'books-reader.viewport')
  assert.equal(overlay.def.locale, 'books-reader-client')
  assert.equal(overlay.component, exp.BooksViewport)
  assert.equal(overlay.def.inject().viewport, main.def.inject().viewport, '占位与视口必须共享同一个 store')
  assert.equal(typeof overlay.def.inject().source.get, 'function', '视口需要外部书库目录 store')
  assert.equal(overlay.def.inject().source, registered.find((r) => r.def.name === 'plugins.row.config').def.inject().source, '视口与配置页共享同一个书库目录 store')

  const config = registered.find((r) => r.def.name === 'plugins.row.config')
  assert.ok(config, 'missing plugins.row.config registration')
  assert.equal(config.def.key, '@wenxpro/dsh-books-reader#books-reader')
  assert.equal(config.def.locale, 'books-reader-client')
  assert.equal(config.component, exp.BooksSourceConfig)
})

test('BooksIcon 渲染指定尺寸的 svg（aria-hidden）', () => {
  const { exp } = loadBundle()
  const icon = exp.BooksIcon({ size: 22 })
  assert.equal(icon.type, 'svg')
  assert.equal(icon.props.width, 22)
  assert.equal(icon.props['aria-hidden'], 'true')
  assert.ok(icon.children.length >= 3)
})

test('PanelPlaceholder 首帧渲染 dbr-placeholder 占位', () => {
  const { exp } = loadBundle()
  const viewport = exp.createViewportStore()
  const tree = exp.PanelPlaceholder({ viewport })
  assert.equal(tree.type, 'div')
  assert.equal(tree.props.className, 'dbr-placeholder')
  assert.equal(tree.props['aria-hidden'], 'true')
})

test('BooksViewport：隐藏时仍保留 iframe（只改 display），激活时按矩形定位', () => {
  const { exp } = loadBundle()
  const viewport = exp.createViewportStore()
  viewport.set({ left: 240, top: 48, width: 900, height: 700 })
  const source = readySource(exp)
  const t = (k) => exp.messages.zh[k] ?? k

  // 未激活：display none，但 iframe 已挂载
  const hiddenTree = exp.BooksViewport({ viewport, source, t, usePanelInfo: () => false })
  assert.equal(hiddenTree.type, 'div')
  assert.equal(hiddenTree.props.className, 'dbr-viewport')
  assert.equal(hiddenTree.props.style.display, 'none')
  const hiddenFrame = hiddenTree.children[0]
  assert.equal(hiddenFrame.type, 'iframe')
  assert.equal(hiddenFrame.props.src, '/books-reader/reader/index.html')
  assert.equal(hiddenFrame.props.title, '书房')

  // 激活：显示并贴合测量矩形
  const visibleTree = exp.BooksViewport({ viewport, source, t, usePanelInfo: () => true })
  assert.equal(visibleTree.props.style.display, 'block')
  assert.equal(visibleTree.props.style.left, '240px')
  assert.equal(visibleTree.props.style.top, '48px')
  assert.equal(visibleTree.props.style.width, '900px')
  assert.equal(visibleTree.props.style.height, '700px')
  assert.equal(visibleTree.props.style.zIndex, 10)

  // 书库目录更新后 revision 递增，iframe 以带版本参数的地址重新加载
  const bumped = readySource(exp, { revision: 3 })
  const reloaded = exp.BooksViewport({ viewport, source: bumped, t, usePanelInfo: () => true })
  assert.equal(reloaded.children[0].type, 'iframe')
  assert.equal(reloaded.children[0].props.src, '/books-reader/reader/index.html?v=3')
})

test('BooksViewport：外部书库未配置/无效时显示目录选择引导，不加载 iframe', () => {
  const { exp } = loadBundle()
  const viewport = exp.createViewportStore()
  viewport.set({ left: 240, top: 48, width: 900, height: 700 })
  const source = exp.createSourceStore({ fetch: async () => ({ ok: false, status: 0 }) })
  source.setState({
    loading: false,
    error: '',
    revision: 0,
    info: { configured: false, valid: false, booksDir: '', reason: 'empty' },
  })
  const t = (k) => exp.messages.zh[k] ?? k
  const tree = exp.BooksViewport({ viewport, source, t, usePanelInfo: () => true })
  assert.equal(tree.children[0].type, exp.SourcePanel)

  const panel = exp.SourcePanel({ source, state: source.get(), t, compact: false })
  assert.equal(panel.type, 'div')
  assert.equal(panel.props.className, 'dbr-source')
  const text = flattenText(panel)
  assert.match(text, /选择内容目录/)
  assert.match(text, /阅读器内核随插件内置/)
  assert.match(text, /选择目录…/)
  assert.match(text, /保存并打开/)
  assert.match(text, /尚未选择内容目录/)
  const buttons = collect(panel, (node) => node.type === 'button')
  assert.equal(buttons.length, 2)

  // 已配置但目录无效时显示原因
  source.setState({ info: { configured: true, valid: false, booksDir: '/tmp/nope', reason: 'missing-reader' } })
  const invalidText = flattenText(exp.SourcePanel({ source, state: source.get(), t, compact: false }))
  assert.match(invalidText, /当前目录不可用/)
  assert.match(invalidText, /data\/library\.json/)

  // 已有效时配置组件使用紧凑样式
  const validSource = readySource(exp)
  const config = exp.BooksSourceConfig({ source: validSource, t })
  assert.equal(config.type, exp.SourcePanel)
  const configPanel = exp.SourcePanel(config.props)
  assert.equal(configPanel.type, 'div')
  assert.equal(configPanel.props.className, 'dbr-source-config')
  assert.match(flattenText(configPanel), /当前引用：\/tmp\/books-zh/)
  assert.doesNotMatch(flattenText(configPanel), /也可以稍后在/, '配置页紧凑模式不重复引导提示')
})

test('createSourceStore：校验候选目录、写入 configForms、刷新状态与 revision', async () => {
  const { exp } = loadBundle()
  let current = { configured: true, valid: false, booksDir: '/old', reason: 'missing-reader' }
  const calls = []
  const fetchMock = async (url) => {
    calls.push(url)
    let payload = current
    const q = url.indexOf('?path=')
    if (q >= 0) {
      const candidate = decodeURIComponent(url.slice(q + 6))
      if (candidate === '/good/books-zh') payload = { configured: true, valid: true, booksDir: '/good/books-zh', reason: null }
      else if (candidate === '/bad/books') payload = { configured: true, valid: false, booksDir: '/bad/books', reason: 'missing-reader' }
      else payload = { configured: true, valid: false, booksDir: candidate, reason: 'not-found' }
    }
    return { ok: true, status: 200, json: async () => payload }
  }
  const store = exp.createSourceStore({ fetch: fetchMock, setTimeout: (fn) => { fn(); return 0 } })
  assert.equal(store.get().loading, true)

  const initial = await store.refresh()
  assert.equal(initial.valid, false)
  assert.equal(store.get().loading, false)
  assert.equal(store.get().info.reason, 'missing-reader')
  assert.equal(calls[0], '/books-reader/__dsh/status')

  await assert.rejects(() => store.validateBooksDir(''), (err) => err.code === 'empty')
  await assert.rejects(() => store.validateBooksDir('/bad/books'), (err) => err.code === 'missing-reader')
  await assert.rejects(() => store.applyBooksDir('/good/books-zh'), (err) => err.code === 'config-unavailable')

  const written = []
  store.bindConfigForm({
    set: async (field, value) => {
      written.push([field, value])
      current = { configured: true, valid: true, booksDir: value, reason: null }
      return true
    },
  })
  const applied = await store.applyBooksDir('/good/books-zh')
  assert.equal(applied.valid, true)
  assert.deepEqual(written, [['booksDir', '/good/books-zh']])
  assert.equal(store.get().info.valid, true)
  assert.equal(store.get().info.booksDir, '/good/books-zh')
  assert.equal(store.get().revision, 1)

  store.bindPicker(async () => '/picked/books-zh')
  assert.equal(await store.pickDirectory(), '/picked/books-zh')
  store.bindPicker(null)
  await assert.rejects(() => store.pickDirectory(), (err) => err.code === 'picker-unavailable')
})

test('createViewportStore：get/set/subscribe 与取消订阅', () => {
  const { exp } = loadBundle()
  const store = exp.createViewportStore()
  assert.deepEqual(store.get(), { left: 0, top: 0, width: 0, height: 0 })
  let calls = 0
  const off = store.subscribe(() => { calls += 1 })
  store.set({ left: 1, top: 2, width: 3, height: 4 })
  assert.equal(calls, 1)
  assert.deepEqual(store.get(), { left: 1, top: 2, width: 3, height: 4 })
  off()
  store.set({ left: 5, top: 6, width: 7, height: 8 })
  assert.equal(calls, 1)
})

test('iframe 视口底色跟随宿主设计令牌，不再硬编码纸感米色；目录面板使用 DSH 令牌', () => {
  assert.match(src, /\.dbr-viewport\s*\{[^}]*var\(--dsw-alias-bg-base/)
  assert.match(src, /\.dbr-frame\s*\{[^}]*var\(--dsw-alias-bg-base/)
  assert.match(src, /\.dbr-source\s*\{[^}]*var\(--dsw-alias-bg-base/)
  assert.match(src, /\.dbr-source-card\s*\{[^}]*var\(--dsw-alias-border-l2/)
  assert.match(src, /\.dbr-source-btn--primary\s*\{[^}]*var\(--dsw-alias-link/)
  assert.doesNotMatch(src, /#f2e9d6/i)
})

test('createSourceStore：最近使用的书库目录去重、倒序、最多 5 个', async () => {
  const { exp } = loadBundle()
  const map = new Map()
  const storage = {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)) },
  }
  let current = ''
  const fetchMock = async (url) => {
    let payload
    const q = url.indexOf('?path=')
    if (q >= 0) {
      const candidate = decodeURIComponent(url.slice(q + 6))
      payload = { configured: true, valid: true, booksDir: candidate, reason: null }
    } else {
      payload = { configured: true, valid: true, booksDir: current, reason: null }
    }
    return { ok: true, status: 200, json: async () => payload }
  }
  const store = exp.createSourceStore({ fetch: fetchMock, storage, setTimeout: (fn) => { fn(); return 0 } })
  store.bindConfigForm({
    set: async (_field, value) => {
      current = value
      return true
    },
  })
  assert.deepEqual(store.getRecent(), [])
  await store.applyBooksDir('/books/a')
  await store.applyBooksDir('/books/b')
  await store.applyBooksDir('/books/a')
  assert.deepEqual(store.getRecent(), ['/books/a', '/books/b'])
  assert.equal(map.get('dsh-books-reader:recent-dirs'), JSON.stringify(['/books/a', '/books/b']))

  for (const dir of ['/books/c', '/books/d', '/books/e', '/books/f']) {
    await store.applyBooksDir(dir)
  }
  assert.deepEqual(store.getRecent(), ['/books/f', '/books/e', '/books/d', '/books/c', '/books/a'])
  assert.equal(JSON.parse(map.get('dsh-books-reader:recent-dirs')).length, 5)
})

test('SourcePanel：展示最近使用目录并在紧凑配置页同样可见', () => {
  const { exp } = loadBundle()
  const map = new Map()
  const storage = {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)) },
  }
  const store = exp.createSourceStore({ fetch: async () => ({ ok: false, status: 0 }), storage })
  store.setState({
    loading: false,
    error: '',
    revision: 0,
    info: { configured: true, valid: true, booksDir: '/tmp/books-zh', reason: null },
  })
  store.rememberRecent('/tmp/one')
  store.rememberRecent('/tmp/two')
  const t = (k) => exp.messages.zh[k] ?? k
  const panel = exp.SourcePanel({ source: store, state: store.get(), t, compact: true })
  const text = flattenText(panel)
  assert.match(text, /最近使用/)
  const recent = collect(panel, (node) => node.type === 'button' && String(node.props && node.props.className || '').includes('dbr-source-recent-item'))
  assert.equal(recent.length, 2)
  assert.equal(recent[0].props.title, '/tmp/two')
  assert.equal(recent[1].props.title, '/tmp/one')
  // 点击最近目录会校验并应用（测试中 configForm 未绑定，因此走进度条错误分支并显示失败信息）。
  const buttons = collect(panel, (node) => node.type === 'button')
  assert.ok(buttons.length >= 4)
})

test('BooksViewport：有效书库且可见时显示刷新按钮，隐藏/无效时不显示', () => {
  const { exp } = loadBundle()
  const viewport = exp.createViewportStore()
  viewport.set({ left: 0, top: 0, width: 900, height: 700 })
  const source = readySource(exp, { revision: 2 })
  const t = (k) => exp.messages.zh[k] ?? k

  const visible = exp.BooksViewport({ viewport, source, t, usePanelInfo: () => true })
  assert.equal(visible.children[0].type, 'iframe')
  assert.equal(visible.children[0].props.src, '/books-reader/reader/index.html?v=2')
  assert.equal(visible.children[1].type, 'button')
  assert.equal(visible.children[1].props.className, 'dbr-refresh')
  assert.equal(visible.children[1].props.title, '刷新阅读器（重新加载当前书库）')
  assert.equal(visible.children[1].props['aria-label'], '刷新阅读器（重新加载当前书库）')

  const hidden = exp.BooksViewport({ viewport, source, t, usePanelInfo: () => false })
  assert.equal(hidden.children.length, 1)
  assert.equal(hidden.children[0].type, 'iframe')

  const invalidSource = exp.createSourceStore({ fetch: async () => ({ ok: false, status: 0 }) })
  invalidSource.setState({
    loading: false,
    error: '',
    revision: 0,
    info: { configured: false, valid: false, booksDir: '', reason: 'empty' },
  })
  const invalid = exp.BooksViewport({ viewport, source: invalidSource, t, usePanelInfo: () => true })
  assert.equal(invalid.children.length, 1)
  assert.equal(invalid.children[0].type, exp.SourcePanel)
})

test('最近目录与刷新按钮样式使用宿主令牌', () => {
  assert.match(src, /\.dbr-source-recent-item\s*\{[^}]*var\(--dsw-alias-label-secondary/)
  assert.match(src, /\.dbr-refresh\s*\{[^}]*var\(--dsw-alias-border-l2/)
  assert.match(src, /\.dbr-refresh\s*\{[^}]*backdrop-filter/)
})

test('宿主协议：HOST_PROTOCOL 与 host-contract / reader-core 声明一致', () => {
  const { exp } = loadBundle()
  assert.equal(exp.HOST_PROTOCOL.contract, CONTRACT)
  assert.equal(exp.HOST_PROTOCOL.contract, EMBED_PROTOCOL.contract)
  assert.equal(exp.HOST_PROTOCOL.source, EMBED_PROTOCOL.hostSource)
  assert.equal(exp.HOST_PROTOCOL.version, EMBED_PROTOCOL.version)
  assert.equal(exp.HOST_PROTOCOL.refreshType, EMBED_PROTOCOL.commands.refresh)
  assert.equal(exp.HOST_PROTOCOL.readyType, EMBED_PROTOCOL.events.ready)
})

test('refreshReaderFrame：向同源 iframe 发送 refresh 命令（targetOrigin 为当前源）', () => {
  const { exp } = loadBundle()
  const sent = []
  const frame = { contentWindow: { postMessage: (data, origin) => sent.push({ data, origin }) } }
  assert.equal(exp.refreshReaderFrame(frame), true)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].origin, 'http://host.local')
  assert.deepEqual(sent[0].data, {
    source: 'books-reader-host',
    type: 'refresh',
    contract: 'books-reader-host/1',
    version: 1,
  })
  assert.equal(exp.refreshReaderFrame(null), false)
  assert.equal(exp.refreshReaderFrame({}), false)
  globalThis.window.location.origin = ''
  assert.equal(exp.refreshReaderFrame(frame), false, '缺少 origin 时不发送')
  globalThis.window.location.origin = 'http://host.local'
})

test('BooksViewport：刷新按钮通过 postMessage 通知阅读器重载；切换 revision 改变 iframe 版本参数', () => {
  const { exp } = loadBundle()
  const viewport = exp.createViewportStore()
  viewport.set({ left: 0, top: 0, width: 900, height: 700 })
  const source = readySource(exp, { revision: 2 })
  const t = (k) => exp.messages.zh[k] ?? k
  const tree = exp.BooksViewport({ viewport, source, t, usePanelInfo: () => true })
  assert.equal(tree.children[0].props.src, '/books-reader/reader/index.html?v=2')
  const button = tree.children[1]
  assert.equal(button.type, 'button')
  assert.equal(button.props.className, 'dbr-refresh')
  const sent = []
  const fakeFrame = { contentWindow: { postMessage: (data, origin) => sent.push({ data, origin }) } }
  button.props.onClick()
  assert.equal(sent.length, 0, '直接调用组件时 ref 为空，不应抛错')
  assert.equal(exp.refreshReaderFrame(fakeFrame), true)
  assert.equal(sent[0].data.type, 'refresh')
  assert.equal(sent[0].data.source, 'books-reader-host')
  assert.match(src, /refreshReaderFrame\(frameRef\.current\)/)
  assert.doesNotMatch(src, /contentWindow\.location\.hash/, '刷新不再读取 hash 拼 iframe src，改由 postMessage 让阅读器自行重载')
  assert.doesNotMatch(src, /setReload\(/, '不再维护 reload tick 状态')
})

test('SourcePanel / 错误映射：invalid-library 原因有对应中英文提示', () => {
  const { exp } = loadBundle()
  for (const lang of ['zh', 'en']) {
    assert.ok(exp.messages[lang].sourceReasonInvalidLibrary)
  }
  const store = exp.createSourceStore({ fetch: async () => ({ ok: false, status: 0 }) })
  store.setState({
    loading: false,
    error: '',
    revision: 0,
    info: { configured: true, valid: false, booksDir: '/tmp/bad', reason: 'invalid-library', detail: 'books 应为非空数组' },
  })
  const t = (k) => exp.messages.zh[k] ?? k
  const panel = exp.SourcePanel({ source: store, state: store.get(), t, compact: false })
  const text = flattenText(panel)
  assert.match(text, /当前目录不可用/)
  assert.match(text, /library\.json 无效/)
})

test('SourceSwitcher：正常书架页可切换最近目录/选择/手动路径，BooksViewport 提供入口', () => {
  const { exp } = loadBundle()
  assert.equal(typeof exp.SourceSwitcher, 'function')
  const viewport = exp.createViewportStore()
  viewport.set({ left: 0, top: 0, width: 900, height: 700 })
  const map = new Map()
  const storage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)) },
  }
  const source = exp.createSourceStore({ fetch: async () => ({ ok: false, status: 0 }), storage })
  source.setState({
    loading: false, error: '', revision: 2,
    info: { configured: true, valid: true, booksDir: '/tmp/books-a', reason: null },
  })
  source.rememberRecent('/tmp/books-c')
  source.rememberRecent('/tmp/books-b')
  const t = (k) => exp.messages.zh[k] ?? k

  const tree = exp.BooksViewport({ viewport, source, t, usePanelInfo: () => true })
  assert.equal(tree.children[0].type, 'iframe')
  assert.equal(tree.children[1].props.className, 'dbr-refresh')
  assert.equal(tree.children[2].type, 'button')
  assert.equal(tree.children[2].props.className, 'dbr-source-toggle')
  assert.equal(flattenText(tree.children[2]), '内容目录')
  assert.equal(tree.children[2].props.title, '切换内容目录')

  const panel = exp.SourceSwitcher({ source, state: source.get(), t, onClose: () => {} })
  assert.equal(panel.type, 'div')
  assert.equal(panel.props.className, 'dbr-switcher')
  const text = flattenText(panel)
  assert.match(text, /切换内容目录/)
  assert.match(text, /当前引用：\/tmp\/books-a/)
  assert.match(text, /最近使用/)
  assert.match(text, /\/tmp\/books-c/)
  assert.match(text, /\/tmp\/books-b/)
  assert.match(text, /选择目录…/)
  assert.match(text, /保存并切换/)
  const recent = collect(panel, (node) => node.type === 'button' && String(node.props?.className || '').includes('dbr-source-recent-item'))
  assert.equal(recent.length, 2)
  assert.equal(recent[0].props.title, '/tmp/books-b')
  assert.equal(recent[1].props.title, '/tmp/books-c')
  assert.equal(recent[0].props['aria-current'], 'false')
  const inputs = collect(panel, (node) => node.type === 'input')
  assert.equal(inputs.length, 1)
  assert.equal(inputs[0].props.value, '/tmp/books-a')
})

test('SourceSwitcher 与配置面板均可触发 applyBooksDir 切换并记住最近目录', async () => {
  const { exp } = loadBundle()
  let current = { configured: true, valid: true, booksDir: '/tmp/a', reason: null }
  const written = []
  const fetchMock = async (url) => {
    const q = url.indexOf('?path=')
    if (q >= 0) {
      const candidate = decodeURIComponent(url.slice(q + 6))
      return { ok: true, status: 200, json: async () => ({ configured: true, valid: true, booksDir: candidate, reason: null }) }
    }
    return { ok: true, status: 200, json: async () => current }
  }
  const map = new Map()
  const storage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)) },
  }
  const store = exp.createSourceStore({ fetch: fetchMock, storage, setTimeout: (fn) => { fn(); return 0 } })
  store.bindConfigForm({ set: async (field, value) => { written.push([field, value]); current = { configured: true, valid: true, booksDir: value, reason: null }; return true } })
  assert.equal(store.getRecent().includes('/tmp/a'), false)
  await store.applyBooksDir('/tmp/b')
  assert.deepEqual(written, [['booksDir', '/tmp/b']])
  assert.equal(store.get().revision, 1)
  assert.equal(store.getRecent()[0], '/tmp/b')
  assert.equal(store.get().info.booksDir, '/tmp/b')
})
