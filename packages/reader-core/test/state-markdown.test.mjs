import { test } from 'node:test'
import assert from 'node:assert/strict'

import { parseChapterMarkdown } from '../lib/markdown.js'
import {
  emptyState, normalizeState, loadState, saveState, recordPosition, markRead, markUnread,
  readCount, isRead, getPosition, getLastLocation, progressKey, getProgress,
  bookmarkKey, listBookmarks, addBookmark, removeBookmark,
  buildBackup, parseBackup, applyBackup, BACKUP_FORMAT,
  DEFAULT_SETTINGS, FONT_SIZE_MIN, FONT_SIZE_MAX, TTS_RATES, TEXT_MODES,
} from '../lib/state.js'

function mockStorage() {
  const map = new Map()
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)) },
    removeItem: (k) => { map.delete(k) },
    _map: map,
  }
}

test('parseChapterMarkdown: 标题 / 段落 / 过滤引用与导航', () => {
  assert.deepEqual(parseChapterMarkdown(''), { title: '', paragraphs: [] })
  assert.deepEqual(parseChapterMarkdown('just text'), { title: '', paragraphs: ['just text'] })
  const p = parseChapterMarkdown('# 卷首　戚蓼生序\n\n> 引文\n\n第一段\n\n第二段\n\n---\n\n[目录](x)')
  assert.equal(p.title, '卷首　戚蓼生序')
  assert.deepEqual(p.paragraphs, ['第一段', '第二段'])
})

test('state: 空状态、默认设置与坏数据降级', () => {
  const s = emptyState()
  assert.deepEqual(s.settings, DEFAULT_SETTINGS)
  assert.deepEqual(s.progress, {})
  assert.equal(s.last, null)

  const storage = mockStorage()
  const next = emptyState()
  recordPosition(next, 'hongloumeng', 'huijiao', 1, 0.42)
  markRead(next, 'hongloumeng', 'huijiao', 1)
  saveState(next, storage)
  const loaded = loadState(storage)
  assert.deepEqual(loaded.settings, DEFAULT_SETTINGS)
  assert.equal(loaded.last.chapter, 1)
  assert.equal(getPosition(loaded, 'hongloumeng', 'huijiao', 1), 0.42)
  assert.equal(readCount(loaded, 'hongloumeng', 'huijiao'), 1)

  storage.setItem('books-zh:reader:v1', '{broken json')
  assert.deepEqual(loadState(storage), emptyState())

  const bad = normalizeState({
    settings: { theme: 'weird', fontSize: 999, lineHeight: 9, fontFamily: 'x' },
    progress: { 'a:b': { read: [2, 2, -1, 'x'], positions: { 2: 5, bad: 1 } } },
    last: { bookId: 'a', editionId: 'b', chapter: 'x' },
  })
  assert.equal(bad.settings.theme, DEFAULT_SETTINGS.theme)
  assert.equal(bad.settings.fontSize, FONT_SIZE_MAX)
  assert.equal(bad.settings.lineHeight, DEFAULT_SETTINGS.lineHeight)
  assert.deepEqual(bad.progress['a:b'].read, [2])
  assert.equal(bad.progress['a:b'].positions[2], 1)
  assert.equal(bad.last, null)
})

test('state: 进度读写 / 已读标记 / 字号边界 / 文本版本', () => {
  const s = emptyState()
  recordPosition(s, 'hongloumeng', 'huijiao', 3, 0.5)
  assert.deepEqual(s.last, { bookId: 'hongloumeng', editionId: 'huijiao', chapter: 3 })
  assert.equal(getProgress(s, 'hongloumeng', 'huijiao').positions[3], 0.5)

  markRead(s, 'hongloumeng', 'huijiao', 3)
  markRead(s, 'hongloumeng', 'huijiao', 3)
  assert.equal(readCount(s, 'hongloumeng', 'huijiao'), 1)
  assert.equal(isRead(s, 'hongloumeng', 'huijiao', 3), true)
  markUnread(s, 'hongloumeng', 'huijiao', 3)
  assert.equal(readCount(s, 'hongloumeng', 'huijiao'), 0)
  assert.equal(progressKey('a', 'b'), 'a:b')
  assert.equal(getLastLocation(s).chapter, 3)

  assert.equal(normalizeState({ settings: { fontSize: FONT_SIZE_MIN - 100 } }).settings.fontSize, FONT_SIZE_MIN)
  assert.equal(normalizeState({ settings: { fontSize: FONT_SIZE_MAX + 100 } }).settings.fontSize, FONT_SIZE_MAX)

  assert.deepEqual(TEXT_MODES, ['original', 'plain', 'parallel'])
  assert.deepEqual(TTS_RATES, [1, 1.25, 1.5, 1.75, 2])
  const bad = normalizeState({ settings: { ttsRate: 9, ttsVoice: 123 } })
  assert.equal(bad.settings.ttsRate, DEFAULT_SETTINGS.ttsRate)
  assert.equal(bad.settings.ttsVoice, DEFAULT_SETTINGS.ttsVoice)
  assert.equal(normalizeState({ settings: { ttsRate: 0.75 } }).settings.ttsRate, 1)
  assert.equal(normalizeState({ settings: { ttsRate: 1.75 } }).settings.ttsRate, 1.75)
  assert.equal(normalizeState({ settings: { theme: 'night', fontSize: 20 } }).settings.textMode, 'original')
})

test('state: 书签去重、排序、持久化与删除', () => {
  const s = emptyState()
  const b1 = addBookmark(s, { bookId: 'hongloumeng', editionId: 'huijiao', chapter: 1, paragraph: 5, text: '  卷首  \n 摘录 ', createdAt: 100 })
  const b2 = addBookmark(s, { bookId: 'hongloumeng', editionId: 'huijiao', chapter: 1, paragraph: 2, text: '好了歌', createdAt: 200 })
  assert.ok(b1 && b2)
  addBookmark(s, { bookId: 'hongloumeng', editionId: 'huijiao', chapter: 1, paragraph: 5, text: '新的摘要', createdAt: 400 })
  assert.equal(s.bookmarks.length, 2)
  assert.equal(listBookmarks(s, 'hongloumeng', 'huijiao').find((b) => b.paragraph === 5).text, '新的摘要')
  assert.deepEqual(listBookmarks(s, 'hongloumeng', 'huijiao').map((b) => b.paragraph), [2, 5])
  assert.equal(addBookmark(s, { bookId: 'x', editionId: 'y', chapter: 0, paragraph: 0 }), null)
  assert.equal(addBookmark(s, { bookId: 'x', editionId: 'y', chapter: 1, paragraph: -1 }), null)

  const storage = mockStorage()
  saveState(s, storage)
  const loaded = loadState(storage)
  assert.equal(loaded.bookmarks.length, 2)
  assert.equal(removeBookmark(loaded, bookmarkKey(b2)), true)
  assert.equal(removeBookmark(loaded, 'missing'), false)
  assert.equal(loaded.bookmarks.length, 1)
})

test('state: 备份导出 / 解析 / 合并（不覆盖本机设置与已有继续阅读）', () => {
  const a = emptyState()
  a.settings.theme = 'night'
  a.settings.fontSize = 22
  markRead(a, 'hongloumeng', 'huijiao', 1)
  markRead(a, 'hongloumeng', 'huijiao', 2)
  recordPosition(a, 'hongloumeng', 'huijiao', 2, 0.25)
  addBookmark(a, { bookId: 'hongloumeng', editionId: 'huijiao', chapter: 2, paragraph: 4, text: '甲', createdAt: 10 })

  const backup = buildBackup(a, Date.UTC(2026, 11, 18, 12, 0, 0))
  assert.equal(backup.format, BACKUP_FORMAT)
  assert.equal(backup.version, 1)
  assert.deepEqual(backup.progress['hongloumeng:huijiao'].read, [1, 2])
  assert.equal('settings' in backup, false)
  assert.equal(parseBackup(JSON.stringify(backup)).bookmarks.length, 1)
  assert.throws(() => parseBackup('{bad'), /JSON/)
  assert.throws(() => parseBackup({ format: 'other' }), /不是/)
  assert.throws(() => parseBackup({ format: BACKUP_FORMAT, version: 2 }), /版本/)

  const b = emptyState()
  b.settings.theme = 'paper'
  markRead(b, 'hongloumeng', 'huijiao', 2)
  markRead(b, 'hongloumeng', 'huijiao', 3)
  recordPosition(b, 'hongloumeng', 'huijiao', 2, 0.8)
  recordPosition(b, 'hongloumeng', 'huijiao', 4, 0.5)
  addBookmark(b, { bookId: 'hongloumeng', editionId: 'huijiao', chapter: 2, paragraph: 4, text: '甲', createdAt: 10 })
  const stats = applyBackup(b, backup)
  assert.equal(stats.addedRead, 1)
  assert.deepEqual(getProgress(b, 'hongloumeng', 'huijiao').read, [1, 2, 3])
  assert.equal(getPosition(b, 'hongloumeng', 'huijiao', 2), 0.8)
  assert.equal(b.settings.theme, 'paper')
  assert.equal(b.settings.fontSize, DEFAULT_SETTINGS.fontSize)

  const c = emptyState()
  const statsC = applyBackup(c, backup)
  assert.equal(statsC.addedRead, 2)
  assert.deepEqual(c.last, { bookId: 'hongloumeng', editionId: 'huijiao', chapter: 2 })
  assert.equal(c.settings.theme, DEFAULT_SETTINGS.theme)
})
