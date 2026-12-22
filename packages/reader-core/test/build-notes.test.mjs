import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(HERE, '..', '..', '..')
const BUILD_DATA = path.join(REPO, 'packages', 'reader-core', 'tools', 'build-data.mjs')
const FIXTURE = path.join(REPO, 'fixtures', 'hongloumeng-mini')

function makeNotesRepo(dir, manifest) {
  mkdirSync(path.join(dir, 'packs'), { recursive: true })
  writeFileSync(path.join(dir, 'packs', 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
  for (const file of ['hlm.json.gz', 'hlm.curated.json.gz']) {
    writeFileSync(path.join(dir, 'packs', file), gzipSync(JSON.stringify({ annotations: [], bookmarks: [] })))
  }
  return dir
}

test('build-data --notes：复制公共笔记清单与声明的包；重建时移除清单外的旧文件', () => {
  const tmp = mkdtempSync(path.join(tmpdir(), 'books-public-notes-'))
  try {
    const root = path.join(tmp, 'content')
    cpSync(FIXTURE, root, { recursive: true })
    const notes = makeNotesRepo(path.join(tmp, 'books-notes'), {
      schemaVersion: 1,
      books: { hongloumeng: { annotations: 'hlm.json.gz', curatedAnnotations: 'hlm.curated.json.gz' } },
    })
    // 内容目录里预置一个清单未声明的旧包：重建后应被清掉（防止残留旧文件绕过清单）
    mkdirSync(path.join(root, 'data', 'public-notes'), { recursive: true })
    writeFileSync(path.join(root, 'data', 'public-notes', 'stale.json.gz'), 'old')

    let res = spawnSync(process.execPath, [BUILD_DATA, '--root', root, '--notes', notes], { encoding: 'utf8' })
    assert.equal(res.status, 0, res.stderr + res.stdout)
    const out = path.join(root, 'data', 'public-notes')
    assert.ok(existsSync(path.join(out, 'manifest.json')))
    assert.ok(existsSync(path.join(out, 'hlm.json.gz')))
    assert.ok(existsSync(path.join(out, 'hlm.curated.json.gz')))
    assert.equal(existsSync(path.join(out, 'stale.json.gz')), false)
    const manifest = JSON.parse(readFileSync(path.join(out, 'manifest.json'), 'utf8'))
    assert.equal(manifest.books.hongloumeng.annotations, 'hlm.json.gz')
    assert.match(res.stdout, /公共笔记: 1 本书/)

    // 不传 --notes 时保留已有公共笔记目录不动
    res = spawnSync(process.execPath, [BUILD_DATA, '--root', root], { encoding: 'utf8' })
    assert.equal(res.status, 0, res.stderr + res.stdout)
    assert.ok(existsSync(path.join(out, 'hlm.json.gz')))
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('build-data --notes：清单声明路径穿越或文件缺失时失败', () => {
  const tmp = mkdtempSync(path.join(tmpdir(), 'books-public-notes-bad-'))
  try {
    const root = path.join(tmp, 'content')
    cpSync(FIXTURE, root, { recursive: true })
    const bad = makeNotesRepo(path.join(tmp, 'notes-bad-path'), {
      schemaVersion: 1,
      books: { hongloumeng: { annotations: '../escape.json.gz' } },
    })
    let res = spawnSync(process.execPath, [BUILD_DATA, '--root', root, '--notes', bad], { encoding: 'utf8' })
    assert.notEqual(res.status, 0)
    assert.match(res.stderr + res.stdout, /文件名非法/)

    const missing = makeNotesRepo(path.join(tmp, 'notes-missing'), {
      schemaVersion: 1,
      books: { hongloumeng: { annotations: 'absent.json.gz' } },
    })
    res = spawnSync(process.execPath, [BUILD_DATA, '--root', root, '--notes', missing], { encoding: 'utf8' })
    assert.notEqual(res.status, 0)
    assert.match(res.stderr + res.stdout, /文件缺失/)
    // 失败时不应把旧的 public-notes 清掉（只有全部读取成功才替换）
    assert.ok(existsSync(path.join(root, 'data', 'public-notes', 'manifest.json')))
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})
