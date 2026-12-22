import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  CONTRACT, BOOKS_JSON_CONTRACT, ROUTE_PREFIX, READER_ENTRY, STATUS_ENTRY,
  CONTENT_MANIFEST_CANDIDATES, CONTENT_MANIFEST_URL, CONTENT_RELATIONS_URL, CONTENT_SEARCH_INDEX_URL, EMBED_PROTOCOL,
  isSafeContentPath, toContentPath, relationsPathForManifest, searchIndexPathForManifest,
  publicNotesDirForManifest, publicNotesAllowPaths,
  validateLibrary, buildContentAllowList, validateHostManifest,
} from '../index.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const coreManifest = JSON.parse(readFileSync(path.join(HERE, '..', '..', 'reader-core', 'host-manifest.json'), 'utf8'))
const corePkg = JSON.parse(readFileSync(path.join(HERE, '..', '..', 'reader-core', 'package.json'), 'utf8'))

function sampleLibrary() {
  return {
    books: [
      {
        id: 'hongloumeng',
        title: '红楼梦',
        links: [
          { label: '说明', href: '../红楼梦/README.md' },
          { label: '外链', href: 'https://example.com/x' },
        ],
        editions: [{
          id: 'huijiao',
          name: '脂评汇本',
          chapterCount: 1,
          chapters: [{ n: 1, label: '第一回', name: '甄士隐', file: '../红楼梦/脂评汇本/001-第一回.md' }],
        }],
      },
      {
        id: 'hongloumeng-daodu',
        title: '红楼梦导读',
        editions: [{
          id: 'main',
          name: '导读本',
          chapterCount: 1,
          chapters: [{
            n: 1, label: '第一回', name: '精读一',
            file: '../红楼梦导读/正文/002-第一回精读一.md',
            plainFile: '../红楼梦导读/白话/main/002-第一回精读一.md',
          }],
        }],
      },
    ],
  }
}

test('契约常量与地址保持一致', () => {
  assert.equal(CONTRACT, 'books-reader-host/1')
  assert.equal(BOOKS_JSON_CONTRACT, 'books-reader/1')
  assert.equal(ROUTE_PREFIX, '/books-reader')
  assert.equal(READER_ENTRY, '/books-reader/reader/index.html')
  assert.equal(STATUS_ENTRY, '/books-reader/__dsh/status')
  assert.deepEqual([...CONTENT_MANIFEST_CANDIDATES], ['data/library.json', 'reader/data/library.json'])
  assert.equal(CONTENT_MANIFEST_URL, 'data/library.json')
  assert.equal(CONTENT_RELATIONS_URL, 'data/relations.json')
  assert.equal(CONTENT_SEARCH_INDEX_URL, 'data/search-index.json')
  assert.equal(EMBED_PROTOCOL.contract, CONTRACT)
  assert.equal(EMBED_PROTOCOL.version, 1)
  assert.deepEqual(EMBED_PROTOCOL.attributes, {
    embed: 'data-dsh-embed', theme: 'data-dsh-theme', iosTheme: 'data-ios-theme',
  })
  assert.equal(EMBED_PROTOCOL.events.ready, 'ready')
  assert.equal(EMBED_PROTOCOL.commands.refresh, 'refresh')
})

test('isSafeContentPath / toContentPath：只接受内容目录内的安全相对路径', () => {
  for (const ok of ['红楼梦/脂评汇本/001-第一回.md', 'data/library.json', 'a/b-c_d.md', '红楼梦/README.md']) {
    assert.equal(isSafeContentPath(ok), true, ok)
  }
  for (const bad of ['', '/etc/passwd', '../secret', 'a/../b', 'a/./b', 'a//b', 'a\\b', 'a\0b', 'a?x=1', 'a#frag', './a']) {
    assert.equal(isSafeContentPath(bad), false, JSON.stringify(bad))
  }
  assert.equal(toContentPath('../红楼梦/脂评汇本/001-第一回.md'), '红楼梦/脂评汇本/001-第一回.md')
  assert.equal(toContentPath('红楼梦/001.md'), null, '必须相对 reader 文档（以 ../ 开头）')
  assert.equal(toContentPath('../../secret'), null)
  assert.equal(toContentPath('../a/../secret'), null)
  assert.equal(toContentPath('../'), null)
  assert.equal(toContentPath(null), null)
})

test('relationsPathForManifest / searchIndexPathForManifest：新旧内容布局都与 manifest 同目录', () => {
  assert.equal(relationsPathForManifest('data/library.json'), 'data/relations.json')
  assert.equal(relationsPathForManifest('reader/data/library.json'), 'reader/data/relations.json')
  assert.equal(relationsPathForManifest('../elsewhere/library.json'), null)
  assert.equal(relationsPathForManifest('data/other.json'), null)
  assert.equal(searchIndexPathForManifest('data/library.json'), 'data/search-index.json')
  assert.equal(searchIndexPathForManifest('reader/data/library.json'), 'reader/data/search-index.json')
  assert.equal(searchIndexPathForManifest('../elsewhere/library.json'), null)
  assert.equal(searchIndexPathForManifest('data/other.json'), null)
})

test('validateLibrary：接受合法清单并报告结构问题', () => {
  assert.deepEqual(validateLibrary(sampleLibrary()), [])

  const empty = validateLibrary({ books: [] })
  assert.ok(empty.some((e) => e.includes('非空数组')))
  assert.ok(validateLibrary(null).length > 0)

  const dup = sampleLibrary()
  dup.books[1].id = 'hongloumeng'
  assert.ok(validateLibrary(dup).some((e) => e.includes('id 重复')))

  const badChapter = sampleLibrary()
  badChapter.books[0].editions[0].chapters[0].n = 2
  badChapter.books[0].editions[0].chapters[0].file = '../../etc/passwd'
  badChapter.books[0].editions[0].chapterCount = 2
  const errs = validateLibrary(badChapter)
  assert.ok(errs.some((e) => e.includes('.n 应为 1')))
  assert.ok(errs.some((e) => e.includes('file 应为')))
  assert.ok(errs.some((e) => e.includes('chapterCount')))
})

test('buildContentAllowList：只放行清单与声明的书稿/译文/书页链接', () => {
  const allow = buildContentAllowList(sampleLibrary(), 'data/library.json')
  assert.deepEqual([...allow].sort(), [
    'data/library.json',
    'data/relations.json',
    'data/relations.json.gz',
    'data/search-index.json',
    'data/search-index.json.gz',
    '红楼梦/README.md',
    '红楼梦/脂评汇本/001-第一回.md',
    '红楼梦导读/正文/002-第一回精读一.md',
    '红楼梦导读/白话/main/002-第一回精读一.md',
  ].sort())
  assert.equal(allow.has('README.md'), false)
  assert.equal(allow.has('.git/config'), false)

  const legacy = buildContentAllowList(sampleLibrary(), 'reader/data/library.json')
  assert.ok(legacy.has('reader/data/library.json'))
  assert.ok(legacy.has('reader/data/relations.json'))
  assert.ok(legacy.has('reader/data/search-index.json'))
})

test('公共笔记目录与白名单路径：只放行清单声明的简单文件名，拒绝路径穿越', () => {
  assert.equal(publicNotesDirForManifest('data/library.json'), 'data/public-notes')
  assert.equal(publicNotesDirForManifest('reader/data/library.json'), 'reader/data/public-notes')
  assert.equal(publicNotesDirForManifest('../evil.json'), null)
  assert.deepEqual(publicNotesAllowPaths(null, 'data/library.json'), ['data/public-notes/manifest.json'])
  const paths = publicNotesAllowPaths({
    books: {
      hlm: {
        annotations: 'hlm.json.gz',
        bookmarks: 'hlm-bm.json.gz',
        curatedAnnotations: 'hlm.curated.json.gz',
        curatedBookmarks: '../escape.json.gz',
      },
    },
  }, 'data/library.json')
  assert.deepEqual(paths, [
    'data/public-notes/manifest.json',
    'data/public-notes/hlm.json.gz',
    'data/public-notes/hlm-bm.json.gz',
    'data/public-notes/hlm.curated.json.gz',
  ])
  const allow = buildContentAllowList(sampleLibrary(), 'data/library.json', paths)
  assert.ok(allow.has('data/public-notes/hlm.json.gz'))
  assert.ok(allow.has('data/public-notes/hlm.curated.json.gz'))
  assert.equal(allow.has('data/public-notes/escape.json.gz'), false)
  assert.equal(publicNotesAllowPaths({ books: { x: { annotations: 'sub/file.gz' } } }, 'data/library.json').includes('data/public-notes/sub/file.gz'), false)
})

test('reader-core host-manifest.json 符合契约且版本与包一致', () => {
  assert.deepEqual(validateHostManifest(coreManifest), [])
  assert.equal(coreManifest.package, corePkg.name)
  assert.equal(coreManifest.version, corePkg.version)
  assert.equal(coreManifest.contract, CONTRACT)
  assert.equal(coreManifest.entry, 'index.html')
  assert.equal(coreManifest.hostMode.script, 'host/dsh-embed.js')
  assert.deepEqual(coreManifest.hostMode.stylesBeforeTheme, ['host/dsh-base.css'])
  assert.deepEqual(coreManifest.hostMode.stylesAfterTheme, ['host/dsh-final.css'])
  assert.equal(coreManifest.content.manifestUrl, CONTENT_MANIFEST_URL)
  assert.equal(coreManifest.content.relationsUrl, CONTENT_RELATIONS_URL)

  const wrong = { ...coreManifest, contract: 'books-reader-host/0' }
  assert.ok(validateHostManifest(wrong).some((e) => e.includes('contract')))
  assert.ok(validateHostManifest({ ...coreManifest, hostMode: { ...coreManifest.hostMode, script: '../evil.js' } }).length > 0)
})
