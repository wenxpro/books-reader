import { test } from 'node:test'
import assert from 'node:assert/strict'

import { parseChapterMarkdown } from '../lib/markdown.js'
import {
  emptyState, normalizeState, loadState, saveState, recordPosition, markRead, markUnread,
  readCount, isRead, getPosition, getLastLocation, progressKey, getProgress,
  bookmarkKey, listBookmarks, addBookmark, removeBookmark,
  buildBackup, parseBackup, applyBackup, BACKUP_FORMAT, BACKUP_VERSION,
  listAnnotations, findAnnotation, addAnnotation, setAnnotationNote, setAnnotationColor, removeAnnotation,
  annotationsInGroup, removeAnnotationGroup, HIGHLIGHT_COLORS, DEFAULT_HIGHLIGHT_COLOR, normalizeHighlightColor,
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
  assert.equal(backup.version, BACKUP_VERSION)
  assert.equal(backup.version, 2)
  assert.deepEqual(backup.annotations, [])
  assert.deepEqual(backup.progress['hongloumeng:huijiao'].read, [1, 2])
  assert.equal('settings' in backup, false)
  assert.equal(parseBackup(JSON.stringify(backup)).bookmarks.length, 1)
  assert.throws(() => parseBackup('{bad'), /JSON/)
  assert.throws(() => parseBackup({ format: 'other' }), /不是/)
  assert.throws(() => parseBackup({ format: BACKUP_FORMAT, version: BACKUP_VERSION + 1 }), /版本/)

  // v1 旧备份（没有 annotations 字段）仍可解析和合并
  const v1 = { format: BACKUP_FORMAT, version: 1, exportedAt: '2026-12-01T00:00:00.000Z', progress: backup.progress, last: backup.last, bookmarks: backup.bookmarks }
  const parsedV1 = parseBackup(v1)
  assert.equal(parsedV1.version, 1)
  assert.deepEqual(parsedV1.annotations, [])
  const fromV1 = emptyState()
  const v1Stats = applyBackup(fromV1, v1)
  assert.equal(v1Stats.addedRead, 2)
  assert.equal(v1Stats.addedBookmarks, 1)
  assert.equal(v1Stats.addedAnnotations, 0)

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

test('state: 笔记/划线新增、去重校验、改笔记、删除与备份 v2 合并', () => {
  const s = emptyState()
  const a = addAnnotation(s, { id: 'a1', bookId: 'hongloumeng', editionId: 'huijiao', chapter: 1, paragraph: 2, start: 3, end: 9, exact: '甄士隐', note: '  第一条笔记  ', createdAt: 100 })
  assert.ok(a)
  assert.equal(a.note, '第一条笔记')
  assert.equal(a.id, 'a1')
  assert.equal(addAnnotation(s, { id: 'a1', bookId: 'hongloumeng', editionId: 'huijiao', chapter: 1, paragraph: 2, start: 3, end: 9, exact: '甄士隐' }), null)
  assert.equal(addAnnotation(s, { id: 'bad1', bookId: 'hongloumeng', editionId: 'huijiao', chapter: 1, paragraph: 2, start: 5, end: 5, exact: 'x' }), null)
  assert.equal(addAnnotation(s, { id: 'bad2', bookId: 'hongloumeng', editionId: 'huijiao', chapter: 0, paragraph: 0, start: 0, end: 1, exact: 'x' }), null)
  assert.equal(addAnnotation(s, { id: 'bad3', bookId: 'hongloumeng', editionId: 'huijiao', chapter: 1, paragraph: 0, start: 0, end: 1, exact: '   ' }), null)
  addAnnotation(s, { id: 'a2', bookId: 'hongloumeng', editionId: 'huijiao', chapter: 1, paragraph: 1, start: 0, end: 4, exact: '好了歌', note: '', createdAt: 200 })
  assert.deepEqual(listAnnotations(s, 'hongloumeng', 'huijiao').map((x) => x.id), ['a2', 'a1'])
  assert.equal(findAnnotation(s, 'a1').note, '第一条笔记')
  setAnnotationNote(s, 'a1', '  更新笔记  ')
  assert.equal(findAnnotation(s, 'a1').note, '更新笔记')
  assert.ok(findAnnotation(s, 'a1').updatedAt >= 100)
  assert.equal(removeAnnotation(s, 'missing'), false)
  assert.equal(removeAnnotation(s, 'a2'), true)
  assert.equal(s.annotations.length, 1)

  // 旧本机状态（没有 annotations 字段）正常降级；非法 annotation 被丢弃
  const legacyLoaded = normalizeState({ settings: {}, progress: {}, annotations: [{ id: 'x' }, 123] })
  assert.deepEqual(legacyLoaded.annotations, [])

  // v2 备份包含笔记/划线，并在另一台设备上合并：按 id 去重，同 id 取 updatedAt 较新者
  const backup = buildBackup(s, 1000)
  assert.equal(backup.annotations.length, 1)
  assert.equal(backup.annotations[0].note, '更新笔记')
  const other = emptyState()
  addAnnotation(other, { id: 'b1', bookId: 'hongloumeng', editionId: 'huijiao', chapter: 2, paragraph: 0, start: 0, end: 2, exact: '甲乙', note: '本机', createdAt: 50 })
  const stats = applyBackup(other, backup)
  assert.equal(stats.addedAnnotations, 1)
  assert.equal(stats.totalAnnotations, 2)
  assert.equal(findAnnotation(other, 'a1').note, '更新笔记')
  // 再次导入同 id 的较旧备份不覆盖较新笔记
  const older = JSON.parse(JSON.stringify(backup))
  older.annotations[0].note = '旧笔记'
  older.annotations[0].updatedAt = 1
  const stats2 = applyBackup(other, older)
  assert.equal(stats2.addedAnnotations, 0)
  assert.equal(findAnnotation(other, 'a1').note, '更新笔记')
})

test('state: 跨段划线按段落拆条并用 groupId 关联，整组删除与备份保留', () => {
  const s = emptyState()
  const a = addAnnotation(s, { id: 'g1', bookId: 'b', editionId: 'e', chapter: 1, paragraph: 0, start: 2, end: 6, exact: '跨段一', groupId: 'grp1', createdAt: 1 })
  const b = addAnnotation(s, { id: 'g2', bookId: 'b', editionId: 'e', chapter: 1, paragraph: 1, start: 0, end: 5, exact: '中间段', groupId: 'grp1', createdAt: 2 })
  const c = addAnnotation(s, { id: 'g3', bookId: 'b', editionId: 'e', chapter: 1, paragraph: 2, start: 0, end: 6, exact: '跨段二', groupId: 'grp1', createdAt: 3 })
  const other = addAnnotation(s, { id: 's1', bookId: 'b', editionId: 'e', chapter: 1, paragraph: 1, start: 10, end: 12, exact: '单段' })
  assert.equal(a.groupId, 'grp1')
  assert.equal('groupId' in other, false, '单段记录不写 groupId 字段')
  assert.deepEqual(annotationsInGroup(s, b).map((x) => x.id), ['g1', 'g2', 'g3'])
  assert.deepEqual(annotationsInGroup(s, other).map((x) => x.id), ['s1'])

  // 归一化与备份保留 groupId，旧记录不受影响
  const backup = buildBackup(s, 100)
  assert.deepEqual(backup.annotations.map((x) => x.groupId), ['grp1', 'grp1', 'grp1', undefined])
  const loaded = normalizeState(JSON.parse(JSON.stringify(s)))
  assert.equal(findAnnotation(loaded, 'g2').groupId, 'grp1')
  assert.equal('groupId' in findAnnotation(loaded, 's1'), false)
  const parsed = parseBackup(JSON.stringify(backup))
  assert.deepEqual(parsed.annotations.filter((x) => x.groupId === 'grp1').map((x) => x.id), ['g1', 'g2', 'g3'])

  // 删任意一段 → 整组删除；单段记录只删自己
  assert.equal(removeAnnotationGroup(s, 'g2'), 3)
  assert.deepEqual(s.annotations.map((x) => x.id), ['s1'])
  assert.equal(removeAnnotationGroup(s, 's1'), 1)
  assert.equal(removeAnnotationGroup(s, 'missing'), 0)
})

test('state: 划线颜色 color 默认 amber、白名单归一化、换色与备份兼容', () => {
  assert.deepEqual(HIGHLIGHT_COLORS, ['amber', 'rose', 'sage', 'sky', 'lilac'])
  assert.equal(DEFAULT_HIGHLIGHT_COLOR, 'amber')
  assert.equal(normalizeHighlightColor('sky'), 'sky')
  assert.equal(normalizeHighlightColor('neon'), 'amber')
  assert.equal(normalizeHighlightColor(undefined), 'amber')

  const s = emptyState()
  const legacyShape = addAnnotation(s, { id: 'c1', bookId: 'b', editionId: 'e', chapter: 1, paragraph: 0, start: 0, end: 2, exact: '旧划', createdAt: 1 })
  assert.equal(legacyShape.color, 'amber', '未指定颜色默认 amber')
  const rose = addAnnotation(s, { id: 'c2', bookId: 'b', editionId: 'e', chapter: 1, paragraph: 1, start: 0, end: 2, exact: '粉划', color: 'rose', createdAt: 2 })
  assert.equal(rose.color, 'rose')
  const bad = addAnnotation(s, { id: 'c3', bookId: 'b', editionId: 'e', chapter: 1, paragraph: 2, start: 0, end: 2, exact: '坏色', color: 'neon', createdAt: 3 })
  assert.equal(bad.color, 'amber', '未知颜色回退 amber')

  // 换色
  assert.equal(setAnnotationColor(s, 'c2', 'sky').color, 'sky')
  assert.equal(findAnnotation(s, 'c2').updatedAt >= 2, true)
  assert.equal(setAnnotationColor(s, 'c2', 'neon').color, 'amber')
  setAnnotationColor(s, 'c2', 'lilac')
  assert.equal(setAnnotationColor(s, 'missing', 'rose'), null)

  // 旧本机状态 / 备份里没有 color 的记录按 amber 处理；备份保留 color
  const loaded = normalizeState({ settings: {}, progress: {}, annotations: [
    { id: 'old', bookId: 'b', editionId: 'e', chapter: 1, paragraph: 0, start: 0, end: 2, exact: '旧数据' },
  ] })
  assert.equal(loaded.annotations[0].color, 'amber')
  const backup = buildBackup(s, 10)
  assert.equal(backup.annotations.find((x) => x.id === 'c2').color, 'lilac')
  const parsed = parseBackup(JSON.stringify(backup))
  assert.equal(parsed.annotations.find((x) => x.id === 'c2').color, 'lilac')
  const v1Like = parseBackup(JSON.stringify({ format: BACKUP_FORMAT, version: 1, progress: {}, last: null, bookmarks: [] }))
  assert.deepEqual(v1Like.annotations, [])
})
