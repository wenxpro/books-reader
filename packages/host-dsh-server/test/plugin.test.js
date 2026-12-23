import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  apply, name, inject, Config, CONTRACT, ROUTE_PREFIX, READER_ENTRY, STATUS_ENTRY, READER_CORE_INFO,
  createStaticResource, resolveBooksRoot, inspectBooksDir, normalizeBooksDir,
} from '../src/index.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PKG_DIR = path.resolve(HERE, '..')
const REPO = path.resolve(HERE, '..', '..', '..')
const FIXTURE = path.join(REPO, 'fixtures', 'hongloumeng-mini')
const SERVER = PKG_DIR
const LIB_READER = path.join(PKG_DIR, 'lib', 'reader-core')

function fakeCtx() {
  const routes = []
  const commands = []
  const effects = []
  return {
    webServer: {
      register(route) { routes.push(route); return () => { route.disposed = true } },
    },
    commands: {
      register(def) { commands.push(def); return () => { def.disposed = true } },
    },
    effect(fn, label) { effects.push({ fn, label }) },
    routes,
    commandsList: commands,
    effects,
  }
}

function tempDir(prefix) {
  return mkdtempSync(path.join(tmpdir(), prefix))
}

function copyFixture() {
  const dir = path.join(tempDir('books-reader-content-'), 'content')
  cpSync(FIXTURE, dir, { recursive: true })
  return dir
}

function remove(dir) {
  rmSync(dir, { recursive: true, force: true })
}

function resourceFor(booksDir) {
  return createStaticResource(() => booksDir)
}

test('入口导出：name / inject / Config / apply，契约与版本信息', () => {
  assert.equal(name, '@wenxpro/dsh-books-reader')
  assert.deepEqual(inject, ['webServer', 'commands'])
  assert.equal(typeof apply, 'function')
  assert.equal(CONTRACT, 'books-reader-host/1')
  assert.deepEqual(READER_CORE_INFO, { package: '@wenxpro/books-reader-core', version: '0.4.0', contract: CONTRACT })
  assert.ok(Config != null)
})

test('Config schema：enabled 默认 true，booksDir 为 volatile 字符串', () => {
  const parsed = Config['~standard'].validate({})
  assert.equal(parsed.issues, undefined, JSON.stringify(parsed.issues))
  assert.equal(parsed.value.enabled, true)
  assert.equal(typeof parsed.value.booksDir.get, 'function')
  assert.equal(parsed.value.booksDir.get(), '')
  assert.equal(Config.dict.booksDir.meta.volatile, true)
  const parsed2 = Config['~standard'].validate({ enabled: false, booksDir: '/tmp/content' })
  assert.equal(parsed2.value.enabled, false)
  assert.equal(parsed2.value.booksDir.get(), '/tmp/content')
})

test('inspectBooksDir / normalizeBooksDir：空、不存在、缺清单、无效清单与有效布局', () => {
  const dir = tempDir('books-reader-inspect-')
  const outside = path.join(dir, 'outside')
  mkdirSync(outside, { recursive: true })
  try {
    assert.deepEqual(inspectBooksDir(''), {
      configured: false, valid: false, booksDir: '', reason: 'empty', detail: '', layout: null, manifestPath: null,
    })
    assert.equal(inspectBooksDir('   ').reason, 'empty')
    assert.equal(inspectBooksDir('/definitely/not/a/content/root').reason, 'not-found')
    const emptyDir = path.join(dir, 'empty')
    mkdirSync(emptyDir)
    const missing = inspectBooksDir(emptyDir)
    assert.equal(missing.reason, 'missing-library')
    assert.equal(missing.valid, false)

    // 新布局：data/library.json
    const ok = inspectBooksDir(FIXTURE)
    assert.equal(ok.valid, true)
    assert.equal(ok.reason, null)
    assert.equal(ok.layout, 'data')
    assert.equal(ok.manifestPath, 'data/library.json')
    assert.equal(ok.booksDir, FIXTURE)
    assert.equal(normalizeBooksDir(FIXTURE), FIXTURE)
    assert.equal(normalizeBooksDir(''), '')
    assert.equal(resolveBooksRoot({ booksDir: FIXTURE }), FIXTURE)
    assert.equal(resolveBooksRoot({ booksDir: outside }), '')

    // 无效清单：books 空 / 坏 JSON / 章节路径越界
    const badDir = path.join(dir, 'bad')
    mkdirSync(path.join(badDir, 'data'), { recursive: true })
    writeFileSync(path.join(badDir, 'data', 'library.json'), JSON.stringify({ books: [] }))
    const bad = inspectBooksDir(badDir)
    assert.equal(bad.valid, false)
    assert.equal(bad.reason, 'invalid-library')
    assert.match(bad.detail, /非空数组/)
    writeFileSync(path.join(badDir, 'data', 'library.json'), '{broken')
    assert.match(inspectBooksDir(badDir).detail, /JSON/)
    writeFileSync(path.join(badDir, 'data', 'library.json'), JSON.stringify({
      books: [{ id: 'x', title: 'X', editions: [{ id: 'main', name: 'M', chapterCount: 1, chapters: [{ n: 1, label: '一', name: 'x', file: '../../etc/passwd' }] }] }],
    }))
    const traversal = inspectBooksDir(badDir)
    assert.equal(traversal.reason, 'invalid-library')
    assert.match(traversal.detail, /file 应为/)
  } finally {
    remove(dir)
  }
})

test('旧布局 reader/data/library.json 兼容：layout=legacy-reader，仍由服务端返回 reader-core 页面', async () => {
  const dir = tempDir('books-reader-legacy-')
  const legacy = path.join(dir, 'legacy-books')
  try {
    mkdirSync(path.join(legacy, 'reader', 'data'), { recursive: true })
    cpSync(path.join(FIXTURE, '红楼梦'), path.join(legacy, '红楼梦'), { recursive: true })
    cpSync(path.join(FIXTURE, '红楼梦导读'), path.join(legacy, '红楼梦导读'), { recursive: true })
    cpSync(path.join(FIXTURE, 'data', 'library.json'), path.join(legacy, 'reader', 'data', 'library.json'))
    cpSync(path.join(FIXTURE, 'data', 'relations.json'), path.join(legacy, 'reader', 'data', 'relations.json'))
    // 旧仓库里的 reader/index.html 不应再被服务端使用
    writeFileSync(path.join(legacy, 'reader', 'index.html'), '<html><body>OLD-EXTERNAL-READER</body></html>')

    const info = inspectBooksDir(legacy)
    assert.equal(info.valid, true)
    assert.equal(info.layout, 'legacy-reader')
    assert.equal(info.manifestPath, 'reader/data/library.json')

    const resource = resourceFor(legacy)
    const page = await resource(new Request('http://host' + READER_ENTRY))
    assert.equal(page.status, 200)
    const html = await page.text()
    assert.equal(html, readFileSync(path.join(LIB_READER, 'index.html'), 'utf8'))
    assert.doesNotMatch(html, /OLD-EXTERNAL-READER/)
    assert.match(html, /host\/dsh-embed\.js/)

    const libRes = await resource(new Request('http://host/books-reader/reader/data/library.json'))
    assert.equal(libRes.status, 200)
    assert.equal((await libRes.json()).books.length, 2)
    const relRes = await resource(new Request('http://host/books-reader/reader/data/relations.json'))
    assert.equal(relRes.status, 200)
    assert.equal((await relRes.json()).relations.length, 2)
  } finally {
    remove(dir)
  }
})

test('apply 注册 /books-reader 路由与 /books 命令并绑定 effect；enabled:false 不注册', () => {
  const ctx = fakeCtx()
  apply(ctx, {})
  assert.equal(ctx.routes.length, 1)
  assert.equal(ctx.routes[0].kind, 'prefix')
  assert.equal(ctx.routes[0].path, ROUTE_PREFIX)
  assert.equal(typeof ctx.routes[0].resource, 'function')
  assert.equal(ctx.commandsList.length, 1)
  assert.equal(ctx.commandsList[0].name, 'books')
  assert.equal(ctx.effects.length, 2)
  const disposeRoute = ctx.effects[0].fn()
  assert.equal(typeof disposeRoute, 'function')
  disposeRoute()
  assert.equal(ctx.routes[0].disposed, true)
  assert.equal(ctx.commandsList[0].disposed, undefined)
  const disposeCommand = ctx.effects[1].fn()
  disposeCommand()
  assert.equal(ctx.commandsList[0].disposed, true)

  const off = fakeCtx()
  apply(off, { enabled: false })
  assert.equal(off.routes.length, 0)
  assert.equal(off.commandsList.length, 0)
  assert.equal(off.effects.length, 0)
})

test('/books 命令：普通文本与 --json（夹具）', async () => {
  const ctx = fakeCtx()
  apply(ctx, { booksDir: FIXTURE })
  const cmd = ctx.commandsList[0]

  const plain = await cmd.handler({ rawInput: '' })
  assert.equal(plain.kind, 'success')
  assert.match(plain.text, /书房已就绪/)
  assert.match(plain.text, /红楼梦/)
  assert.match(plain.text, /红楼梦导读/)
  assert.ok(plain.text.includes(READER_ENTRY))

  const json = await cmd.handler({ rawInput: '--json' })
  assert.equal(json.kind, 'success')
  const data = JSON.parse(json.text)
  assert.equal(data.contract, 'books-reader/1')
  assert.equal(data.hostContract, CONTRACT)
  assert.equal(data.reader, READER_ENTRY)
  assert.equal(data.content.layout, 'data')
  assert.equal(data.content.manifestPath, 'data/library.json')
  assert.equal(data.books.length, 2)
  assert.deepEqual(data.books.map((b) => b.title).sort(), ['红楼梦', '红楼梦导读'].sort())
  const hlm = data.books.find((b) => b.id === 'hongloumeng')
  assert.deepEqual(hlm.editions.map((e) => [e.id, e.chapterCount]), [['huijiao', 1]])
  const daodu = data.books.find((b) => b.id === 'hongloumeng-daodu')
  assert.equal(daodu.type, 'commentary')
  assert.deepEqual(daodu.editions.map((e) => [e.id, e.chapterCount]), [['main', 1]])
})

test('未配置或无效内容目录：命令报错、入口/数据返回 503', async () => {
  const dir = tempDir('books-reader-bad-')
  try {
    const ctxEmpty = fakeCtx()
    apply(ctxEmpty, {})
    const res = await ctxEmpty.commandsList[0].handler({ rawInput: '' })
    assert.equal(res.kind, 'error')
    assert.match(res.text, /尚未选择内容目录/)
    const page = await ctxEmpty.routes[0].resource(new Request('http://host' + READER_ENTRY))
    assert.equal(page.status, 503)
    assert.match(await page.text(), /尚未选择内容目录/)

    const badDir = path.join(dir, 'bad')
    mkdirSync(path.join(badDir, 'data'), { recursive: true })
    writeFileSync(path.join(badDir, 'data', 'library.json'), JSON.stringify({ books: [] }))
    const ctxBad = fakeCtx()
    apply(ctxBad, { booksDir: badDir })
    const res2 = await ctxBad.commandsList[0].handler({ rawInput: '--json' })
    assert.equal(res2.kind, 'error')
    assert.match(res2.text, /library\.json 无效/)
    const page2 = await ctxBad.routes[0].resource(new Request('http://host' + READER_ENTRY))
    assert.equal(page2.status, 503)
    const data2 = await ctxBad.routes[0].resource(new Request('http://host/books-reader/reader/data/library.json'))
    assert.equal(data2.status, 503)
  } finally {
    remove(dir)
  }
})

test('提交的夹具模式：服务端只托管 reader-core 资源与白名单内容', async () => {
  const resource = resourceFor(FIXTURE)

  const redirect = await resource(new Request('http://host/books-reader'))
  assert.equal(redirect.status, 302)
  assert.equal(redirect.headers.get('location'), READER_ENTRY)
  assert.equal((await resource(new Request('http://host/books-reader/'))).status, 302)
  assert.equal((await resource(new Request('http://host/books-reader/reader'))).status, 302)

  const page = await resource(new Request('http://host' + READER_ENTRY))
  assert.equal(page.status, 200)
  assert.match(page.headers.get('content-type'), /text\/html/)
  const html = await page.text()
  assert.match(html, /href="host\/dsh-base\.css/)
  assert.match(html, /href="theme-ios\.css/)
  assert.match(html, /href="host\/dsh-final\.css/)
  assert.match(html, /src="\.\/host\/dsh-embed\.js/)
  assert.doesNotMatch(html, /dsh-theme\.css/)
  assert.equal(html, readFileSync(path.join(LIB_READER, 'index.html'), 'utf8'))

  for (const [url, type, needle] of [
    ['http://host/books-reader/reader/app.js', /javascript/, 'books-reader-host/1'],
    ['http://host/books-reader/reader/vendor/ionic.css', /text\/css/, '--ion-color-primary'],
    ['http://host/books-reader/reader/lib/host-bridge.js', /javascript/, 'books-reader-host/1'],
    ['http://host/books-reader/reader/host/dsh-embed.js', /javascript/, 'data-dsh-embed'],
    ['http://host/books-reader/reader/host/dsh-base.css', /text\/css/, 'html[data-dsh-embed]'],
    ['http://host/books-reader/reader/host/dsh-final.css', /text\/css/, '--dsh-surface-hover'],
    ['http://host/books-reader/reader/theme-ios.css', /text\/css/, 'html[data-ios-theme]'],
    ['http://host/books-reader/reader/manifest.webmanifest', /manifest\+json/, 'standalone'],
  ]) {
    const res = await resource(new Request(url))
    assert.equal(res.status, 200, url)
    assert.match(res.headers.get('content-type'), type, url)
    assert.ok((await res.text()).includes(needle), url + ' 缺少 ' + needle)
  }

  const libRes = await resource(new Request('http://host/books-reader/reader/data/library.json'))
  assert.equal(libRes.status, 200)
  assert.match(libRes.headers.get('content-type'), /application\/json/)
  assert.equal((await libRes.json()).books.length, 2)
  const relRes = await resource(new Request('http://host/books-reader/reader/data/relations.json'))
  assert.equal((await relRes.json()).relations.length, 2)
  const indexRes = await resource(new Request('http://host/books-reader/reader/data/search-index.json'))
  assert.equal(indexRes.status, 200)
  assert.match(indexRes.headers.get('content-type'), /application\/json/)
  const searchIndex = await indexRes.json()
  assert.equal(searchIndex.books.length, 2)
  assert.ok(searchIndex.books.some((book) => book.id === 'hongloumeng'))

  // 公共笔记包：清单与声明文件放行，未声明 404
  const pubManifestRes = await resource(new Request('http://host/books-reader/data/public-notes/manifest.json'))
  assert.equal(pubManifestRes.status, 200)
  const pubManifest = await pubManifestRes.json()
  assert.equal(pubManifest.books.hongloumeng.annotationsCount, 2)
  assert.equal((await resource(new Request('http://host/books-reader/data/public-notes/hongloumeng.json.gz'))).status, 200)
  assert.equal((await resource(new Request('http://host/books-reader/data/public-notes/hongloumeng.curated.json.gz'))).status, 200)
  assert.equal((await resource(new Request('http://host/books-reader/data/public-notes/undeclared.json.gz'))).status, 404)

  // .gz 旁路与原 JSON 同源：解压后内容一致
  for (const gzUrl of [
    'http://host/books-reader/reader/data/relations.json.gz',
    'http://host/books-reader/reader/data/search-index.json.gz',
  ]) {
    const gzRes = await resource(new Request(gzUrl))
    assert.equal(gzRes.status, 200, gzUrl)
    const plain = JSON.parse(gunzipSync(Buffer.from(await gzRes.arrayBuffer())).toString('utf8'))
    assert.ok(Array.isArray(plain.books) || Array.isArray(plain.relations), gzUrl)
  }

  const chapterUrl = 'http://host/books-reader/' + encodeURIComponent('红楼梦') + '/' + encodeURIComponent('脂评汇本') + '/' + encodeURIComponent('001-卷首.md')
  const chapter = await resource(new Request(chapterUrl))
  assert.equal(chapter.status, 200)
  assert.match(chapter.headers.get('content-type'), /text\/markdown/)
  const md = await chapter.text()
  assert.match(md, /戚蓼生序/)
  assert.match(md, /字字看来皆是血/)

  const daoduUrl = 'http://host/books-reader/' + encodeURIComponent('红楼梦导读') + '/' + encodeURIComponent('正文') + '/' + encodeURIComponent('001-第一回精读一.md')
  const daodu = await resource(new Request(daoduUrl))
  assert.equal(daodu.status, 200)
  assert.match(await daodu.text(), /甄士隐/)

  // 清单声明的书页说明链接可以访问
  const readme = await resource(new Request('http://host/books-reader/' + encodeURIComponent('红楼梦') + '/README.md'))
  assert.equal(readme.status, 200)
  assert.match(await readme.text(), /夹具节选/)

  // 未被清单声明的文件一律 404（根 README、book.json、links 源数据、旧 reader 资源等）
  for (const rel of [
    'README.md',
    encodeURIComponent('红楼梦') + '/book.json',
    'links/hongloumeng-mini.jsonl',
    encodeURIComponent('红楼梦') + '/.git/config',
    'reader/README.md',
    'reader/package.json',
    'reader/data/other.json',
    'reader/dsh-theme.css',
    'reader/dsh-embed.js',
  ]) {
    const res = await resource(new Request('http://host/books-reader/' + rel))
    assert.equal(res.status, 404, rel)
  }

  const missing = await resource(new Request('http://host/books-reader/reader/nope.js'))
  assert.equal(missing.status, 404)

  const head = await resource(new Request('http://host' + READER_ENTRY, { method: 'HEAD' }))
  assert.equal(head.status, 200)
  assert.equal(head.body, null)
  assert.ok(Number(head.headers.get('content-length')) > 100)

  const post = await resource(new Request('http://host' + READER_ENTRY, { method: 'POST' }))
  assert.equal(post.status, 405)
  assert.equal(post.headers.get('allow'), 'GET, HEAD')

  const traversal = await resource(new Request('http://host/books-reader/%2e%2e%2fpackage.json'))
  assert.equal(traversal.status, 400)
  const dotdot = await resource(new Request('http://host/books-reader/reader/../../package.json'))
  assert.equal(dotdot.status, 404)
  const badPath = await resource(new Request('http://host/books-reader/reader/%5c..%5cpackage.json'))
  assert.equal(badPath.status, 400)
})

test('符号链接逃逸：允许清单内的路径若指向内容目录之外也返回 404', async () => {
  const dir = tempDir('books-reader-symlink-')
  const content = path.join(dir, 'content')
  const outside = path.join(dir, 'outside.txt')
  try {
    cpSync(FIXTURE, content, { recursive: true })
    writeFileSync(outside, 'TOP-SECRET-OUTSIDE')
    rmSync(path.join(content, '红楼梦', 'README.md'))
    symlinkSync(outside, path.join(content, '红楼梦', 'README.md'))
    const resource = resourceFor(content)
    const res = await resource(new Request('http://host/books-reader/' + encodeURIComponent('红楼梦') + '/README.md'))
    assert.equal(res.status, 404)
    assert.doesNotMatch(await res.text(), /TOP-SECRET-OUTSIDE/)
    const allowed = await resource(new Request('http://host/books-reader/' + encodeURIComponent('红楼梦') + '/' + encodeURIComponent('脂评汇本') + '/' + encodeURIComponent('001-卷首.md')))
    assert.equal(allowed.status, 200)
  } finally {
    remove(dir)
  }
})

test('状态 API：契约版本、布局字段、候选目录校验不写入配置', async () => {
  const ctx = fakeCtx()
  apply(ctx, {})
  const resource = ctx.routes[0].resource

  const initial = await (await resource(new Request('http://host' + STATUS_ENTRY))).json()
  assert.equal(initial.contract, CONTRACT)
  assert.equal(initial.configured, false)
  assert.equal(initial.valid, false)
  assert.equal(initial.reason, 'empty')
  assert.equal(initial.layout, null)
  assert.equal(initial.theme, 'reader-core')
  assert.equal(initial.runtime, false)
  assert.deepEqual(initial.reader, READER_CORE_INFO)

  const candidate = await (await resource(new Request('http://host' + STATUS_ENTRY + '?path=' + encodeURIComponent(FIXTURE)))).json()
  assert.equal(candidate.valid, true)
  assert.equal(candidate.configured, true)
  assert.equal(candidate.booksDir, FIXTURE)
  assert.equal(candidate.reason, null)
  assert.equal(candidate.layout, 'data')
  assert.equal(candidate.manifestPath, 'data/library.json')
  assert.equal(candidate.runtime, false)

  const badCandidate = await (await resource(new Request('http://host' + STATUS_ENTRY + '?path=' + encodeURIComponent('/no/such/content')))).json()
  assert.equal(badCandidate.valid, false)
  assert.equal(badCandidate.reason, 'not-found')

  const stillEmpty = await (await resource(new Request('http://host' + STATUS_ENTRY))).json()
  assert.equal(stillEmpty.valid, false)

  const head = await resource(new Request('http://host' + STATUS_ENTRY, { method: 'HEAD' }))
  assert.equal(head.status, 200)
  assert.equal(head.body, null)
  assert.match(head.headers.get('content-type'), /application\/json/)
})

test('volatile booksDir 运行时切换即时生效；临时 /books set 与配置变更自动失效', async () => {
  const dir = tempDir('books-reader-switch-')
  const a = path.join(dir, 'a')
  const b = path.join(dir, 'b')
  try {
    cpSync(FIXTURE, a, { recursive: true })
    cpSync(FIXTURE, b, { recursive: true })
    // 在 b 的清单里改书名，便于区分当前生效目录
    const libB = JSON.parse(readFileSync(path.join(b, 'data', 'library.json'), 'utf8'))
    libB.books[0].title = '红楼梦·乙'
    writeFileSync(path.join(b, 'data', 'library.json'), JSON.stringify(libB, null, 2))

    let current = a
    const config = { enabled: true, booksDir: { get: () => current } }
    const ctx = fakeCtx()
    apply(ctx, config)
    const resource = ctx.routes[0].resource
    const cmd = ctx.commandsList[0]

    const first = await (await resource(new Request('http://host/books-reader/reader/data/library.json'))).json()
    assert.equal(first.books[0].title, '红楼梦')

    current = b
    const second = await (await resource(new Request('http://host/books-reader/reader/data/library.json'))).json()
    assert.equal(second.books[0].title, '红楼梦·乙')
    const status = await (await resource(new Request('http://host' + STATUS_ENTRY))).json()
    assert.equal(status.booksDir, b)
    assert.equal(status.valid, true)

    // 临时切换回 a
    const setA = await cmd.handler({ rawInput: 'set "' + a + '"' })
    assert.equal(setA.kind, 'success')
    assert.match(setA.text, /临时切换/)
    const statusOverride = await (await resource(new Request('http://host' + STATUS_ENTRY))).json()
    assert.equal(statusOverride.booksDir, a)
    assert.equal(statusOverride.runtime, true)
    const libOverride = await (await resource(new Request('http://host/books-reader/reader/data/library.json'))).json()
    assert.equal(libOverride.books[0].title, '红楼梦')

    const pathInfo = await cmd.handler({ rawInput: 'path' })
    assert.match(pathInfo.text, /临时/)
    assert.ok(pathInfo.text.includes(a))

    const badSet = await cmd.handler({ rawInput: 'set /definitely/not/a/content/root' })
    assert.equal(badSet.kind, 'error')
    assert.match(badSet.text, /内容目录不存在/)
    assert.equal((await cmd.handler({ rawInput: 'set' })).kind, 'error')

    const refresh = await cmd.handler({ rawInput: 'refresh' })
    assert.equal(refresh.kind, 'success')
    assert.match(refresh.text, /刷新/)

    // 配置页保存新目录（volatile 配置变化）→ 临时覆盖自动清除
    current = a
    const syncedA = await (await resource(new Request('http://host' + STATUS_ENTRY))).json()
    assert.equal(syncedA.booksDir, a)
    assert.equal(syncedA.runtime, false)
    const cleared = await cmd.handler({ rawInput: 'set "' + b + '"' })
    assert.equal(cleared.kind, 'success')
    const overrideB = await (await resource(new Request('http://host' + STATUS_ENTRY))).json()
    assert.equal(overrideB.booksDir, b)
    assert.equal(overrideB.runtime, true)
    current = b
    const afterConfigChange = await (await resource(new Request('http://host' + STATUS_ENTRY))).json()
    assert.equal(afterConfigChange.booksDir, b)
    assert.equal(afterConfigChange.runtime, false)
    const resetAgain = await cmd.handler({ rawInput: 'reset' })
    assert.match(resetAgain.text, /没有临时内容目录/)

    // 用文件内容变更验证清单缓存按 mtime/size 失效（切回 a）
    current = a
    const libA = JSON.parse(readFileSync(path.join(a, 'data', 'library.json'), 'utf8'))
    libA.books[0].title = '红楼梦·甲改'
    writeFileSync(path.join(a, 'data', 'library.json'), JSON.stringify(libA, null, 2))
    const updated = await cmd.handler({ rawInput: '--json' })
    const parsed = JSON.parse(updated.text)
    assert.ok(parsed.books.some((book) => book.title === '红楼梦·甲改'))
  } finally {
    remove(dir)
  }
})

test('ETag / Last-Modified 与条件请求 304（内容、清单与 reader-core 资源）', async () => {
  const resource = resourceFor(FIXTURE)
  const targets = [
    'http://host/books-reader/' + encodeURIComponent('红楼梦') + '/' + encodeURIComponent('脂评汇本') + '/' + encodeURIComponent('001-卷首.md'),
    'http://host/books-reader/reader/data/library.json',
    'http://host/books-reader/reader/theme-ios.css',
    'http://host/books-reader/reader/index.html',
  ]
  for (const url of targets) {
    const first = await resource(new Request(url))
    assert.equal(first.status, 200, url)
    const etag = first.headers.get('etag')
    const lastModified = first.headers.get('last-modified')
    assert.ok(etag, url + ' 缺 etag')
    assert.ok(lastModified, url + ' 缺 last-modified')
    const body = await first.text()
    const noneMatch = await resource(new Request(url, { headers: { 'if-none-match': etag } }))
    assert.equal(noneMatch.status, 304, url)
    assert.equal(noneMatch.body, null)
    const since = await resource(new Request(url, { headers: { 'if-modified-since': lastModified } }))
    assert.equal(since.status, 304, url)
    const stale = await resource(new Request(url, { headers: { 'if-none-match': '"stale"' } }))
    assert.equal(stale.status, 200, url)
    assert.equal(await stale.text(), body)
    const head = await resource(new Request(url, { method: 'HEAD', headers: { 'if-none-match': etag } }))
    assert.equal(head.status, 304, url)
    assert.equal(head.body, null)
  }
})

test('内容清单更新后白名单同步更新：新增章节可访问，未声明的仍 404', async () => {
  const dir = copyFixture()
  try {
    const extra = path.join(dir, '红楼梦', '脂评汇本', '002-新回.md')
    writeFileSync(extra, '# 第二回　新回\n\n新增正文。\n')
    const libPath = path.join(dir, 'data', 'library.json')
    const lib = JSON.parse(readFileSync(libPath, 'utf8'))
    lib.books[0].editions[0].chapters.push({ n: 2, label: '第二回', name: '新回', file: '../红楼梦/脂评汇本/002-新回.md' })
    lib.books[0].editions[0].chapterCount = 2
    lib.books[0].editions[0].groups = [{ label: '第 1–2 回', from: 1, to: 2 }]
    writeFileSync(libPath, JSON.stringify(lib, null, 2))

    const resource = resourceFor(dir)
    const beforeLib = await (await resource(new Request('http://host/books-reader/reader/data/library.json'))).json()
    assert.equal(beforeLib.books[0].editions[0].chapterCount, 2)
    const newUrl = 'http://host/books-reader/' + encodeURIComponent('红楼梦') + '/' + encodeURIComponent('脂评汇本') + '/' + encodeURIComponent('002-新回.md')
    const res = await resource(new Request(newUrl))
    assert.equal(res.status, 200)
    assert.match(await res.text(), /新增正文/)
    // 未在清单声明的文件依然拒绝
    const undeclared = await resource(new Request('http://host/books-reader/' + encodeURIComponent('红楼梦') + '/book.json'))
    assert.equal(undeclared.status, 404)
  } finally {
    remove(dir)
  }
})

test('注入的 reader-core 版本与 host-manifest 一致，且服务端不依赖外部目录的 reader/ 文件', async () => {
  const coreManifest = JSON.parse(readFileSync(path.join(LIB_READER, 'host-manifest.json'), 'utf8'))
  assert.equal(coreManifest.contract, CONTRACT)
  assert.equal(coreManifest.package, READER_CORE_INFO.package)
  assert.equal(coreManifest.version, READER_CORE_INFO.version)
  assert.equal(readFileSync(path.join(LIB_READER, 'theme-ios.css'), 'utf8'), readFileSync(path.join(REPO, 'packages', 'reader-core', 'theme-ios.css'), 'utf8'))
  assert.equal(readFileSync(path.join(SERVER, 'lib', 'host-contract.js'), 'utf8'), readFileSync(path.join(REPO, 'packages', 'host-contract', 'index.js'), 'utf8'))

  // 即使外部目录没有 reader/ 子目录，也能完整提供阅读器
  const dir = tempDir('books-reader-no-reader-')
  try {
    cpSync(FIXTURE, dir, { recursive: true })
    rmSync(path.join(dir, 'reader'), { recursive: true, force: true })
    const resource = resourceFor(dir)
    const page = await resource(new Request('http://host' + READER_ENTRY))
    assert.equal(page.status, 200)
    assert.match(await page.text(), /host\/dsh-base\.css/)
  } finally {
    remove(dir)
  }
})
