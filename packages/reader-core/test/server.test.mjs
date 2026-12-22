import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const CORE = path.resolve(HERE, '..')
const REPO = path.resolve(CORE, '..', '..')
const FIXTURE = path.join(REPO, 'fixtures', 'hongloumeng-mini')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address()
      srv.close(() => resolve(port))
    })
  })
}

test('server.mjs：本地预览服务托管 reader-core、映射内容清单并按白名单返回书稿', async () => {
  const port = await freePort()
  const child = spawn(process.execPath, [path.join(CORE, 'server.mjs'), '--content', FIXTURE, '--port', String(port)], {
    cwd: CORE,
    env: { ...process.env, HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  child.stdout.on('data', (d) => { output += d })
  child.stderr.on('data', (d) => { output += d })
  const base = `http://127.0.0.1:${port}`
  try {
    let up = false
    for (let i = 0; i < 60; i++) {
      try {
        const res = await fetch(base + '/reader/')
        if (res.ok) { up = true; break }
      } catch { /* retry */ }
      await sleep(100)
    }
    assert.ok(up, '预览服务未启动：' + output.slice(0, 400))

    const page = await fetch(base + '/reader/')
    const html = await page.text()
    assert.match(html, /host\/dsh-embed\.js/)
    assert.match(html, /theme-ios\.css/)
    assert.match(html, /host\/dsh-base\.css/)

    const redirect = await fetch(base + '/reader', { redirect: 'manual' })
    assert.equal(redirect.status, 302)
    assert.equal(redirect.headers.get('location'), '/reader/')

    for (const asset of ['/reader/host/dsh-base.css', '/reader/host/dsh-final.css', '/reader/host/dsh-embed.js', '/reader/lib/host-bridge.js', '/reader/theme-ios.css']) {
      const res = await fetch(base + asset)
      assert.equal(res.status, 200, asset)
    }

    const lib = await (await fetch(base + '/reader/data/library.json')).json()
    assert.equal(lib.books.length, 2)
    const rels = await (await fetch(base + '/reader/data/relations.json')).json()
    assert.equal(rels.relations.length, 2)
    const search = await (await fetch(base + '/reader/data/search-index.json')).json()
    assert.equal(search.books.length, 2)
    assert.ok(search.books[0].editions[0].chapters[0].paragraphs.length > 0)

    // 公共笔记（books-notes 发布包）：清单与声明的按书包放行，未声明的仍 404
    const pubManifest = await (await fetch(base + '/data/public-notes/manifest.json')).json()
    assert.equal(pubManifest.schemaVersion, 1)
    assert.equal(pubManifest.books.hongloumeng.annotationsCount, 2)
    const pubPack = await fetch(base + '/data/public-notes/hongloumeng.json.gz')
    assert.equal(pubPack.status, 200)
    assert.ok((await pubPack.arrayBuffer()).byteLength > 0)
    assert.equal((await fetch(base + '/data/public-notes/hongloumeng.curated.json.gz')).status, 200)
    assert.equal((await fetch(base + '/data/public-notes/undeclared.json.gz')).status, 404)

    const chapter = await fetch(base + '/' + encodeURIComponent('红楼梦') + '/' + encodeURIComponent('脂评汇本') + '/' + encodeURIComponent('001-卷首.md'))
    assert.equal(chapter.status, 200)
    assert.match(await chapter.text(), /戚蓼生序/)
    const readme = await fetch(base + '/' + encodeURIComponent('红楼梦') + '/README.md')
    assert.equal(readme.status, 200)

    assert.equal((await fetch(base + '/README.md')).status, 404)
    assert.equal((await fetch(base + '/' + encodeURIComponent('红楼梦') + '/book.json')).status, 404)
    assert.equal((await fetch(base + '/links/hongloumeng-mini.jsonl')).status, 404)
    assert.equal((await fetch(base + '/reader/package.json')).status, 404)
    assert.equal((await fetch(base + '/%2e%2e%2fpackage.json')).status, 400)
  } finally {
    child.kill('SIGTERM')
    await new Promise((resolve) => {
      const timer = setTimeout(() => { child.kill('SIGKILL'); resolve() }, 1500)
      child.once('exit', () => { clearTimeout(timer); resolve() })
    })
  }
})
