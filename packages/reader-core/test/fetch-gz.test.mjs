import { test } from 'node:test'
import assert from 'node:assert/strict'
import { gzipSync } from 'node:zlib'

import { fetchJsonGz } from '../lib/fetch-gz.js'

const DATA = { books: [{ id: 'b1' }], note: '演示数据' }

function fakeFetch({ gzStatus = 200, rawStatus = 200 } = {}) {
  const calls = []
  const impl = async (url) => {
    calls.push(url)
    if (url.endsWith('.gz')) {
      if (gzStatus !== 200) return { ok: false, status: gzStatus, body: null }
      return { ok: true, status: 200, body: new Blob([gzipSync(JSON.stringify(DATA))]).stream() }
    }
    if (rawStatus !== 200) return { ok: false, status: rawStatus, json: async () => { throw new Error('no json') } }
    return { ok: true, status: 200, json: async () => DATA }
  }
  impl.calls = calls
  return impl
}

test('fetchJsonGz：优先 .gz 并解压解析，不请求原 JSON', async () => {
  const impl = fakeFetch()
  const data = await fetchJsonGz('data/search-index.json', impl)
  assert.deepEqual(data, DATA)
  assert.deepEqual(impl.calls, ['data/search-index.json.gz'])
})

test('fetchJsonGz：.gz 返回 404 时回退原 JSON', async () => {
  const impl = fakeFetch({ gzStatus: 404 })
  const data = await fetchJsonGz('data/search-index.json', impl)
  assert.deepEqual(data, DATA)
  assert.deepEqual(impl.calls, ['data/search-index.json.gz', 'data/search-index.json'])
})

test('fetchJsonGz：无 DecompressionStream 时直接走原 JSON', async () => {
  const impl = fakeFetch()
  const saved = globalThis.DecompressionStream
  globalThis.DecompressionStream = undefined
  try {
    const data = await fetchJsonGz('data/search-index.json', impl)
    assert.deepEqual(data, DATA)
    assert.deepEqual(impl.calls, ['data/search-index.json'])
  } finally {
    globalThis.DecompressionStream = saved
  }
})

test('fetchJsonGz：.gz 与原 JSON 都失败时抛错', async () => {
  const impl = fakeFetch({ gzStatus: 404, rawStatus: 500 })
  await assert.rejects(() => fetchJsonGz('data/search-index.json', impl), /HTTP 500/)
})

test('fetchGzJson：直接解压 .gz 文件，404 或无解压能力时抛错', async () => {
  const { fetchGzJson } = await import('../lib/fetch-gz.js')
  const impl = async (url) => {
    assert.equal(url, 'data/public-notes/hlm.json.gz')
    return { ok: true, status: 200, body: new Blob([gzipSync(JSON.stringify(DATA))]).stream() }
  }
  assert.deepEqual(await fetchGzJson('data/public-notes/hlm.json.gz', impl), DATA)
  await assert.rejects(() => fetchGzJson('data/public-notes/hlm.json.gz', async () => ({ ok: false, status: 404 })), /HTTP 404/)
  const saved = globalThis.DecompressionStream
  globalThis.DecompressionStream = undefined
  try {
    await assert.rejects(() => fetchGzJson('data/public-notes/hlm.json.gz', impl), /不支持解压/)
  } finally {
    globalThis.DecompressionStream = saved
  }
})
