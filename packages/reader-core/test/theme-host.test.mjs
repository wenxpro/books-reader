import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { EMBED_PROTOCOL, CONTRACT } from '../../host-contract/index.js'
import { HOST_BRIDGE_CONTRACT, installHostBridge } from '../lib/host-bridge.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const CORE = path.resolve(HERE, '..')
const read = (rel) => readFileSync(path.join(CORE, rel), 'utf8')

test('index.html 按固定顺序加载基础样式、宿主嵌入层与单一 iOS 主题', () => {
  const html = read('index.html')
  assert.match(html, /data-ios-theme="light"/)
  const order = [
    'href="style.css',
    'href="host/dsh-base.css',
    'href="theme-ios.css',
    'href="host/dsh-final.css',
    'src="./host/dsh-embed.js',
    'src="./app.js',
  ].map((needle) => html.indexOf(needle))
  for (let i = 0; i < order.length; i++) assert.ok(order[i] >= 0, `index.html 缺少 ${i}`)
  for (let i = 1; i < order.length; i++) assert.ok(order[i - 1] < order[i], '资源顺序错误：' + i)
  assert.doesNotMatch(html, /dsh-theme\.css/, '不再需要服务端拼装 dsh-theme.css')
})

test('theme-ios.css 是唯一外观源：覆盖 light / white / dark 且不依赖 data-theme / data-dsh-embed', () => {
  const css = read('theme-ios.css')
  assert.match(css, /html\[data-ios-theme\] \{/)
  assert.match(css, /html\[data-ios-theme="white"\]/)
  assert.match(css, /html\[data-ios-theme="dark"\]/)
  assert.match(css, /--ios-accent: #007aff/)
  assert.match(css, /--ios-accent: #0a84ff/)
  assert.match(css, /--bg: var\(--ios-grouped-bg\)/)
  assert.doesNotMatch(css, /data-theme/)
  assert.doesNotMatch(css, /data-dsh-embed/)
  assert.doesNotMatch(css, /同步一份|sync-theme/, '主题注释不应再提到跨仓库同步')
})

test('搜索框视觉由 IonSearchbar 承载，输入框不叠全局 focus-visible 方框且在点击事件内同步聚焦', () => {
  const css = read('style.css')
  const iosCss = read('theme-ios.css')
  assert.match(iosCss, /\.sheet--search\s+\.search-box\s*\{[^}]*border:\s*0;/)
  assert.match(iosCss, /\.sheet--search\s+\.search-box\s+ion-searchbar\.search-input\s*\{[^}]*--background:\s*var\(--ios-fill\)/)
  assert.match(css, /html\[data-theme\] input:focus-visible[\s\S]*?outline:\s*none/)
  assert.match(css, /ion-modal\.sheet-modal\s*\{[^}]*bottom:\s*var\(--keyboard-inset, 0px\)/)
  const searchSheet = read('src/components/sheets/SearchSheet.vue')
  const mountBlock = searchSheet.slice(searchSheet.indexOf('onMounted(function ()'), searchSheet.indexOf('watch(function () { return sheet.presentCount; }'))
  const focusAt = mountBlock.indexOf('focusSearchbar()')
  assert.ok(focusAt >= 0, '搜索面板应在打开时聚焦 IonSearchbar')
  assert.ok(focusAt < mountBlock.indexOf('requestAnimationFrame'), '搜索输入框应在 rAF 前同步聚焦（iOS 键盘）')
  const events = read('src/core/global-events.js')
  assert.match(events, /visualViewport\.addEventListener\('resize', syncKeyboardInset\)/)
  assert.match(events, /window\.__setKeyboardInset = function/)
  const mainActivity = readFileSync(path.resolve(CORE, '..', '..', 'apps', 'mobile', 'android', 'app', 'src', 'main', 'java', 'com', 'bookszh', 'reader', 'MainActivity.java'), 'utf8')
  assert.match(mainActivity, /WindowInsetsCompat\.Type\.ime\(\)/)
  assert.match(mainActivity, /__setKeyboardInset/)
})

test('DSH 嵌入布局只放在 host/dsh-base.css 与 host/dsh-final.css，并由 data-dsh-embed 限定', () => {
  for (const file of ['host/dsh-base.css', 'host/dsh-final.css']) {
    const css = read(file)
    const blocks = css.split('}')
    let selectors = 0
    for (const raw of blocks) {
      const brace = raw.lastIndexOf('{')
      if (brace < 0) continue
      const prelude = raw.slice(0, brace).split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('/*') && !line.startsWith('*')).join(' ')
      if (!prelude) continue
      const head = prelude.split(',')[0].trim()
      if (head.startsWith('@')) continue
      selectors += 1
      assert.ok(head.startsWith('html[data-dsh-embed]'), `${file} 存在未限定的选择器：${head}`)
    }
    assert.ok(selectors >= 2, `${file} 选择器数量异常：${selectors}`)
  }
})

test('host/dsh-embed.js 首帧同步宿主主题并标记嵌入属性，不依赖 requestAnimationFrame', () => {
  const js = read('host/dsh-embed.js')
  assert.match(js, /data-dsh-embed/)
  assert.match(js, /data-dsh-theme/)
  assert.match(js, /data-ios-theme/)
  assert.match(js, /--dsw-alias-bg-base/)
  assert.doesNotMatch(js, /requestAnimationFrame\s*\(/)
  assert.match(js, /navigator\.serviceWorker\.register = function/)
  const html = read('index.html')
  assert.ok(html.indexOf('host/dsh-embed.js') < html.indexOf('</head>'), '主题桥应在 head 同步执行')
})

test('Capacitor 移动端构建脚本从 monorepo reader-core 与外置内容目录生成 www', () => {
  const build = readFileSync(path.resolve(CORE, '..', '..', 'apps', 'mobile', 'scripts', 'build-web.mjs'), 'utf8')
  assert.match(build, /'theme-ios\.css'/)
  assert.match(build, /readerDirs = \['lib', 'vendor', 'host'\]/)
  assert.match(build, /packages', 'reader-core'/)
  assert.match(build, /CONTENT_MANIFEST_CANDIDATES/)
  assert.match(build, /toContentPath/)
  const pkg = JSON.parse(read('package.json'))
  assert.equal(pkg.dependencies['@wenxpro/books-reader-host-contract'], pkg.version)
  assert.ok(pkg.files.includes('server.mjs'))
  assert.ok(existsSync(path.join(CORE, 'server.mjs')))
})

test('host-manifest.json：声明契约、入口、宿主模式资源与内容 URL', () => {
  const manifest = JSON.parse(read('host-manifest.json'))
  assert.equal(manifest.contract, CONTRACT)
  assert.equal(manifest.entry, 'index.html')
  assert.equal(manifest.hostMode.script, 'host/dsh-embed.js')
  assert.deepEqual(manifest.hostMode.stylesBeforeTheme, ['host/dsh-base.css'])
  assert.deepEqual(manifest.hostMode.stylesAfterTheme, ['host/dsh-final.css'])
  assert.equal(manifest.hostMode.embedAttribute, EMBED_PROTOCOL.attributes.embed)
  assert.equal(manifest.hostMode.themeAttribute, EMBED_PROTOCOL.attributes.theme)
  assert.equal(manifest.protocol.embed, CONTRACT)
  assert.equal(manifest.protocol.readyType, EMBED_PROTOCOL.events.ready)
  assert.equal(manifest.protocol.refreshType, EMBED_PROTOCOL.commands.refresh)
  for (const rel of [manifest.hostMode.script, ...manifest.hostMode.stylesBeforeTheme, ...manifest.hostMode.stylesAfterTheme, manifest.hostMode.themeSource]) {
    assert.ok(existsSync(path.join(CORE, rel)), 'host-manifest 引用的文件不存在：' + rel)
  }
})

test('应用启动同步 data-ios-theme 并接入宿主桥 postMessage 协议', () => {
  const appState = read('src/core/app-state.js')
  const boot = read('src/core/boot.js')
  assert.match(appState, /html\.dataset\.iosTheme = /)
  assert.match(boot, /installHostBridge\(\)/)
  assert.match(boot, /hostBridge\.ready\(/)
  assert.equal(HOST_BRIDGE_CONTRACT, CONTRACT)
  assert.equal(HOST_BRIDGE_CONTRACT, EMBED_PROTOCOL.contract)
})

test('Service Worker 预缓存清单中的文件都存在（含宿主嵌入文件）', () => {
  const swText = read('sw.js')
  const m = /const SHELL_URLS = \[([\s\S]*?)\];/.exec(swText)
  assert.ok(m, '没找到 SHELL_URLS')
  const urls = [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1])
  assert.ok(urls.length >= 15)
  for (const u of urls) {
    const rel = u === './' ? 'index.html' : u.replace(/^\.\//, '')
    // data/library.json 与 data/relations.json 由外置内容目录提供（DSH 服务端映射 / fixture 内置），不随 reader-core 发布。
    const base = rel.startsWith('data/') ? path.resolve(CORE, '..', '..', 'fixtures', 'hongloumeng-mini') : CORE
    assert.ok(existsSync(path.join(base, rel)), '预缓存文件不存在：' + rel)
  }
  assert.ok(urls.includes('./host/dsh-base.css'))
  assert.ok(urls.includes('./host/dsh-final.css'))
  assert.ok(urls.includes('./host/dsh-embed.js'))
  assert.ok(urls.includes('./lib/host-bridge.js'))
  assert.ok(urls.includes('./theme-ios.css'))
})

function fakeWindow({ sameOrigin = true, withParent = true } = {}) {
  const listeners = new Map()
  const posted = []
  const win = {
    location: {
      origin: 'http://host.local',
      hash: '#/read/hongloumeng/huijiao/1',
      reloaded: 0,
      reload() { this.reloaded += 1 },
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type).add(fn)
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn)
    },
    emit(type, event) {
      for (const fn of listeners.get(type) || []) fn(event)
    },
  }
  const parent = {
    location: { origin: sameOrigin ? 'http://host.local' : 'http://other.local' },
    postMessage(data, origin) { posted.push({ data, origin }) },
  }
  win.parent = withParent ? parent : win
  return { win, parent, posted }
}

test('host-bridge：同源 iframe 中发送 ready，收到宿主 refresh 后重载，校验来源/契约', () => {
  const { win, parent, posted } = fakeWindow()
  const bridge = installHostBridge({ window: win })
  bridge.ready({ hash: '#/read/hongloumeng/huijiao/1' })
  assert.equal(posted.length, 1)
  assert.deepEqual(posted[0].data, {
    source: EMBED_PROTOCOL.source,
    type: EMBED_PROTOCOL.events.ready,
    contract: CONTRACT,
    version: EMBED_PROTOCOL.version,
    hash: '#/read/hongloumeng/huijiao/1',
  })
  assert.equal(posted[0].origin, 'http://host.local')

  // 非父窗口 / 错误来源 / 错误契约的消息都应被忽略
  win.emit('message', { source: {}, origin: 'http://host.local', data: { source: EMBED_PROTOCOL.hostSource, type: 'refresh', contract: CONTRACT } })
  win.emit('message', { source: parent, origin: 'http://evil.local', data: { source: EMBED_PROTOCOL.hostSource, type: 'refresh', contract: CONTRACT } })
  win.emit('message', { source: parent, origin: 'http://host.local', data: { source: EMBED_PROTOCOL.hostSource, type: 'refresh', contract: 'books-reader-host/0' } })
  assert.equal(win.location.reloaded, 0)

  win.emit('message', {
    source: parent,
    origin: 'http://host.local',
    data: { source: EMBED_PROTOCOL.hostSource, type: EMBED_PROTOCOL.commands.refresh, contract: CONTRACT },
  })
  assert.equal(win.location.reloaded, 1)

  bridge.dispose()
  win.emit('message', {
    source: parent,
    origin: 'http://host.local',
    data: { source: EMBED_PROTOCOL.hostSource, type: EMBED_PROTOCOL.commands.refresh, contract: CONTRACT },
  })
  assert.equal(win.location.reloaded, 1)
})

test('host-bridge：独立打开或跨源 iframe 时不发消息、不注册行为', () => {
  const standalone = fakeWindow({ withParent: false })
  const a = installHostBridge({ window: standalone.win })
  a.ready()
  assert.equal(standalone.posted.length, 0)
  a.dispose()

  const cross = fakeWindow({ sameOrigin: false })
  const b = installHostBridge({ window: cross.win })
  b.ready()
  assert.equal(cross.posted.length, 0)
  b.dispose()
})
