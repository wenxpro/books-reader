import { test } from 'node:test'
import assert from 'node:assert/strict'

import { parseRoute, shelfHash, bookHash, readHash } from '../lib/router.js'

test('parseRoute: 书架 / 书页 / 阅读器', () => {
  assert.deepEqual(parseRoute(''), { name: 'shelf' })
  assert.deepEqual(parseRoute('#/'), { name: 'shelf' })
  assert.deepEqual(parseRoute('#/book/hongloumeng'), { name: 'book', bookId: 'hongloumeng', editionId: null })
  assert.deepEqual(parseRoute('#/book/hongloumeng/huijiao'), { name: 'book', bookId: 'hongloumeng', editionId: 'huijiao' })
  assert.deepEqual(parseRoute('#/read/hongloumeng/huijiao/1'), { name: 'read', bookId: 'hongloumeng', editionId: 'huijiao', n: 1 })
  assert.deepEqual(parseRoute('#/read/hongloumeng-daodu/main/1?p=0'), { name: 'read', bookId: 'hongloumeng-daodu', editionId: 'main', n: 1, paragraph: 0 })
  assert.equal(parseRoute('#/read/hongloumeng/huijiao/1?p=bad').paragraph, undefined)
  assert.equal(parseRoute('#/read/hongloumeng/huijiao/1?p=-1').paragraph, undefined)
})

test('parseRoute: 非法输入走 notfound', () => {
  assert.equal(parseRoute('#/nope').name, 'notfound')
  assert.equal(parseRoute('#/read/hongloumeng/huijiao/0').name, 'notfound')
  assert.equal(parseRoute('#/read/hongloumeng/huijiao/abc').name, 'notfound')
  assert.equal(parseRoute('#/read/hongloumeng/huijiao').name, 'notfound')
  assert.equal(parseRoute('#/book/hongloumeng/huijiao/extra').name, 'notfound')
})

test('hash 构造函数可被 parseRoute 还原', () => {
  assert.equal(parseRoute(shelfHash()).name, 'shelf')
  const b = parseRoute(bookHash('hongloumeng', 'huijiao'))
  assert.equal(b.name, 'book')
  assert.equal(b.editionId, 'huijiao')
  const r = parseRoute(readHash('hongloumeng', 'huijiao', 1))
  assert.equal(r.name, 'read')
  assert.equal(r.n, 1)
  const rp = parseRoute(readHash('hongloumeng-daodu', 'main', 1, 2))
  assert.equal(rp.name, 'read')
  assert.equal(rp.bookId, 'hongloumeng-daodu')
  assert.equal(rp.paragraph, 2)
})
