#!/usr/bin/env node
/**
 * 发布包烟测（不依赖作者 profile / 真实 API）：
 *   npm pack 服务端与客户端 → 解包到临时 DSH profile 的 node_modules →
 *   从解包后的入口 apply()、执行 /books 命令并请求 /books-reader 路由 →
 *   检查发布包内含 reader-core 运行时与契约、且不含本机绝对路径/密钥。
 *
 * 用法：node scripts/smoke-clean-install.mjs
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const root = resolve(HERE, '..')
const fixture = join(root, 'fixtures', 'hongloumeng-mini')
const temp = mkdtempSync(join(tmpdir(), 'books-reader-smoke-'))
let failed = false
const check = (name, ok, detail = '') => {
  if (ok) console.log(`  ✅ ${name}`)
  else { failed = true; console.error(`  ❌ ${name}${detail ? `：${detail}` : ''}`) }
}

try {
  const pkgRoot = join(root, 'packages')
  const entries = readdirSync(pkgRoot).map((n) => join(pkgRoot, n)).filter((p) => existsSync(join(p, 'package.json')))
  let server = null
  let client = null
  for (const dir of entries) {
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    if (pkg.dsh?.bundle?.patch) server = { dir, pkg }
    if (pkg.dsh?.client) client = { dir, pkg }
  }
  if (!server || !client) {
    console.error('找不到服务端/客户端包')
    process.exit(1)
  }

  // npm pack 会触发服务端包的 prepack（node ../../scripts/sync-core.mjs）生成 lib/。
  const pack = (dir) => execFileSync('npm', ['pack', '--pack-destination', temp, '--silent'], {
    cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim().split('\n').pop().trim()
  const serverTgz = pack(server.dir)
  const clientTgz = pack(client.dir)
  console.log(`打包：${serverTgz}\n      ${clientTgz}`)

  const serverFiles = execFileSync('tar', ['-tzf', join(temp, serverTgz)], { encoding: 'utf8' }).trim().split('\n')
  check('服务端 tarball 含内置 reader-core 入口', serverFiles.includes('package/lib/reader-core/index.html'))
  check('服务端 tarball 含 host 嵌入模式资源', ['package/lib/reader-core/host/dsh-base.css', 'package/lib/reader-core/host/dsh-final.css', 'package/lib/reader-core/host/dsh-embed.js', 'package/lib/reader-core/theme-ios.css'].every((f) => serverFiles.includes(f)))
  check('服务端 tarball 含宿主契约运行时', serverFiles.includes('package/lib/host-contract.js'))
  check('服务端 tarball 不再含旧 web/ 快照或旧 embed/dsh-theme.css', !serverFiles.some((f) => f.startsWith('package/web/') || f.includes('dsh-theme.css')))

  const profileDir = join(temp, 'dsh-home', 'profiles', 'smoke')
  const scopeOf = (name) => name.split('/')[0]
  const baseOf = (name) => name.split('/')[1]
  const extract = (tgz, name) => {
    const dest = join(profileDir, 'node_modules', scopeOf(name), baseOf(name))
    mkdirSync(dest, { recursive: true })
    execFileSync('tar', ['-xzf', join(temp, tgz), '-C', dest, '--strip-components=1'])
    return dest
  }
  const serverDest = extract(serverTgz, server.pkg.name)
  const clientDest = extract(clientTgz, client.pkg.name)
  // 提供 workspace 根安装好的 schemastery（真实 DSH profile 里由 npm 解析依赖）
  mkdirSync(join(profileDir, 'node_modules'), { recursive: true })
  const dsDir = join(root, 'node_modules', '@deepseek-ai')
  if (existsSync(dsDir)) symlinkSync(dsDir, join(profileDir, 'node_modules', '@deepseek-ai'), 'dir')

  check('服务端包名/版本', JSON.parse(readFileSync(join(serverDest, 'package.json'), 'utf8')).name === server.pkg.name)
  check('客户端 bundle 存在', existsSync(join(clientDest, 'lib', 'client.js')))

  const code = `
    import { apply, name, CONTRACT } from './node_modules/${server.pkg.name}/src/index.js'
    const commands = []
    let route
    const ctx = {
      on() { return () => {} },
      effect() {},
      inject() {},
      logger: { info() {}, warn() {}, error() {} },
      commands: { register(def) { commands.push(def); return () => {} }, list() { return commands } },
      webServer: { register(next) { route = next; return () => {} } },
    }
    apply(ctx, { booksDir: process.env.SMOKE_CONTENT_DIR })
    if (commands.length !== 1) throw new Error('command not registered: ' + commands.length)
    const res = await commands[0].handler({ rawInput: '--json' })
    if (commands[0].name !== 'books') throw new Error('unexpected command: ' + commands[0].name)
    if (res.kind !== 'success') throw new Error('command failed: ' + JSON.stringify(res))
    const data = JSON.parse(res.text)
    if (data.contract !== 'books-reader/1') throw new Error('contract mismatch')
    if (data.hostContract !== CONTRACT || CONTRACT !== 'books-reader-host/1') throw new Error('host contract mismatch')
    if (data.books.length !== 2) throw new Error('fixture books mismatch: ' + data.books.length)
    if (!data.books.some((b) => b.title === '红楼梦') || !data.books.some((b) => b.title === '红楼梦导读')) throw new Error('fixture titles mismatch')
    if (!route || route.path !== '/books-reader') throw new Error('web route missing')

    const status = await (await route.resource(new Request('http://host/books-reader/__dsh/status'))).json()
    if (!status.valid || status.layout !== 'data' || status.theme !== 'reader-core' || status.contract !== CONTRACT) throw new Error('status invalid: ' + JSON.stringify(status))
    if (!status.reader || status.reader.package !== '@wenxpro/books-reader-core' || status.reader.version !== ${JSON.stringify(server.pkg.version)}) throw new Error('reader info mismatch: ' + JSON.stringify(status.reader))

    const page = await route.resource(new Request('http://host/books-reader/reader/index.html'))
    const html = await page.text()
    for (const needle of ['host/dsh-base.css', 'theme-ios.css', 'host/dsh-final.css', 'host/dsh-embed.js']) {
      if (!html.includes(needle)) throw new Error('reader index missing ' + needle)
    }
    if (html.includes('dsh-theme.css')) throw new Error('reader index should not use dsh-theme.css')
    if (html.includes('theme-ios.css') && html.includes('dsh-theme.css')) throw new Error('duplicate themes')

    const embedJs = await route.resource(new Request('http://host/books-reader/reader/host/dsh-embed.js'))
    if (embedJs.status !== 200 || !(await embedJs.text()).includes('data-dsh-embed')) throw new Error('host embed script missing')
    const bridgeJs = await route.resource(new Request('http://host/books-reader/reader/lib/host-bridge.js'))
    if (bridgeJs.status !== 200 || !(await bridgeJs.text()).includes('books-reader-host/1')) throw new Error('host bridge missing')
    const themeCss = await route.resource(new Request('http://host/books-reader/reader/theme-ios.css'))
    if (themeCss.status !== 200 || !(await themeCss.text()).includes('html[data-ios-theme]')) throw new Error('theme-ios.css missing')

    const lib = await route.resource(new Request('http://host/books-reader/reader/data/library.json'))
    if (lib.status !== 200 || (await lib.clone().json()).books.length !== 2) throw new Error('library.json not served from content dir')
    const relations = await route.resource(new Request('http://host/books-reader/reader/data/relations.json'))
    if (relations.status !== 200 || (await relations.json()).relations.length !== 2) throw new Error('relations.json not served from content dir')

    const chapterUrl = 'http://host/books-reader/' + encodeURIComponent('红楼梦') + '/' + encodeURIComponent('脂评汇本') + '/' + encodeURIComponent('001-卷首.md')
    const chapter = await route.resource(new Request(chapterUrl))
    if (chapter.status !== 200) throw new Error('chapter not served: ' + chapter.status)
    const chapterBody = await chapter.clone().text()
    if (!chapterBody.includes('戚蓼生序')) throw new Error('chapter body mismatch')
    const etag = chapter.headers.get('etag')
    if (!etag) throw new Error('etag missing')
    const cached = await route.resource(new Request(chapterUrl, { headers: { 'if-none-match': etag } }))
    if (cached.status !== 304) throw new Error('conditional request should be 304, got ' + cached.status)

    for (const forbidden of ['README.md', encodeURIComponent('红楼梦') + '/book.json', 'links/hongloumeng-mini.jsonl']) {
      const res = await route.resource(new Request('http://host/books-reader/' + forbidden))
      if (res.status !== 404) throw new Error('forbidden path should be 404: ' + forbidden + ' -> ' + res.status)
    }

    const override = await commands[0].handler({ rawInput: 'set ' + process.env.SMOKE_CONTENT_DIR })
    if (override.kind !== 'success') throw new Error('books set failed: ' + JSON.stringify(override))
    const pathInfo = await commands[0].handler({ rawInput: 'path' })
    if (!pathInfo.text.includes('临时')) throw new Error('books path should show runtime override')
    const reset = await commands[0].handler({ rawInput: 'reset' })
    if (reset.kind !== 'success' || !reset.text.includes('已恢复使用配置目录')) throw new Error('books reset failed: ' + JSON.stringify(reset))

    console.log(JSON.stringify({ name, contract: CONTRACT, booksRead: data.books.length, reader: status.reader, theme: status.theme, layout: status.layout, etag304: true, allowList: true, runtime: true }))
  `
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    cwd: profileDir, encoding: 'utf8', env: { ...process.env, SMOKE_CONTENT_DIR: fixture },
  })
  check('解包入口可 apply、执行命令并托管 reader-core/内容白名单', run.status === 0, (run.stderr || run.stdout || '').trim().slice(0, 600))
  if (run.status === 0) console.log(`  ℹ ${run.stdout.trim()}`)

  const bad = []
  const scan = (dir) => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules') continue
      const p = join(dir, name)
      if (statSync(p).isDirectory()) { scan(p); continue }
      if (!/\.(js|mjs|cjs|json|ya?ml|md|svg|txt|css|html)$/.test(name)) continue
      const text = readFileSync(p, 'utf8')
      if (/\/Users\/[A-Za-z0-9_.-]+\/|\/Volumes\/[A-Za-z0-9_.-]+\/|\/home\/[A-Za-z0-9_.-]+\//.test(text)) bad.push(`${p}: abs path`)
      if (/sk-(?:proj-|ant-|live_)?[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(text)) bad.push(`${p}: secret-like`)
    }
  }
  scan(serverDest)
  scan(clientDest)
  check('发布包不含本机绝对路径/密钥形状', bad.length === 0, bad.join(', '))
} finally {
  rmSync(temp, { recursive: true, force: true })
}

if (failed) {
  console.error('\n发布包烟测失败')
  process.exit(1)
}
console.log('\n发布包烟测通过')
