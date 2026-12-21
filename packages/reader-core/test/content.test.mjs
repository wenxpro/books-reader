import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseRoute, shelfHash, bookHash, readHash, parentHashForRoute, routeLinkMode } from '../lib/router.js';
import { parseChapterMarkdown } from '../lib/markdown.js';
import {
  emptyState, normalizeState, loadState, saveState, recordPosition, markRead, markUnread,
  readCount, isRead, getPosition, getLastLocation, progressKey, getProgress,
  bookmarkKey, listBookmarks, addBookmark, removeBookmark,
  buildBackup, parseBackup, applyBackup, BACKUP_FORMAT,
  DEFAULT_SETTINGS, FONT_SIZE_MIN, FONT_SIZE_MAX, TTS_RATES, TEXT_MODES,
} from '../lib/state.js';
import { normalizeSpeechText } from '../lib/tts.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const READER = path.resolve(HERE, '..');
const CONTENT = process.env.BOOKS_DIR ? path.resolve(process.env.BOOKS_DIR) : '';
const MANIFEST_PATH = CONTENT ? ([
  path.join(CONTENT, 'data', 'library.json'),
  path.join(CONTENT, 'reader', 'data', 'library.json'),
].find((p) => existsSync(p)) || '') : '';
const hasContent = !!MANIFEST_PATH;
const manifest = hasContent ? JSON.parse(await readFile(MANIFEST_PATH, 'utf8')) : null;
const RELATIONS_PATH = hasContent ? path.join(path.dirname(MANIFEST_PATH), 'relations.json') : '';
const jpm = manifest ? manifest.books.find((b) => b.id === 'jinpingmei') : null;

function contentPath(readerRelative) {
  const rel = String(readerRelative || '').replace(/^\.\.\//, '');
  return path.resolve(CONTENT, rel);
}

if (!hasContent) {
  test('完整书稿一致性测试（未设置 BOOKS_DIR 或目录缺少内容清单，跳过）', { skip: true }, () => {});
}

if (hasContent) {

function mockStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    _map: map,
  };
}

// ---------- 路由 ----------

test('parseRoute: 书架 / 书页 / 阅读器', () => {
  assert.deepEqual(parseRoute(''), { name: 'shelf' });
  assert.deepEqual(parseRoute('#/'), { name: 'shelf' });
  assert.deepEqual(parseRoute('#/book/jinpingmei'), { name: 'book', bookId: 'jinpingmei', editionId: null });
  assert.deepEqual(parseRoute('#/book/jinpingmei/chongzhen'), { name: 'book', bookId: 'jinpingmei', editionId: 'chongzhen' });
  assert.deepEqual(parseRoute('#/read/jinpingmei/chongzhen/12'), { name: 'read', bookId: 'jinpingmei', editionId: 'chongzhen', n: 12 });
  assert.deepEqual(parseRoute('#/read/jinpingmei/chongzhen/12?p=7'), { name: 'read', bookId: 'jinpingmei', editionId: 'chongzhen', n: 12, paragraph: 7 });
  assert.deepEqual(parseRoute('#/read/jinpingmei/chongzhen/12?p=0'), { name: 'read', bookId: 'jinpingmei', editionId: 'chongzhen', n: 12, paragraph: 0 });
  assert.equal(parseRoute('#/read/jinpingmei/chongzhen/12?p=bad').paragraph, undefined);
  assert.equal(parseRoute('#/read/jinpingmei/chongzhen/12?p=-1').paragraph, undefined);
});

test('parseRoute: 非法输入走 notfound', () => {
  assert.equal(parseRoute('#/nope').name, 'notfound');
  assert.equal(parseRoute('#/read/jinpingmei/chongzhen/0').name, 'notfound');
  assert.equal(parseRoute('#/read/jinpingmei/chongzhen/abc').name, 'notfound');
  assert.equal(parseRoute('#/read/jinpingmei/chongzhen').name, 'notfound');
  assert.equal(parseRoute('#/book/jinpingmei/chongzhen/extra').name, 'notfound');
});

test('hash 构造函数可被 parseRoute 还原', () => {
  assert.equal(parseRoute(shelfHash()).name, 'shelf');
  const b = parseRoute(bookHash('jinpingmei', 'cihua'));
  assert.equal(b.name, 'book');
  assert.equal(b.editionId, 'cihua');
  const r = parseRoute(readHash('jinpingmei', 'chongzhen', 100));
  assert.equal(r.name, 'read');
  assert.equal(r.n, 100);
  const rp = parseRoute(readHash('jinpingmei-daodu', 'main', 3, 1));
  assert.equal(rp.name, 'read');
  assert.equal(rp.bookId, 'jinpingmei-daodu');
  assert.equal(rp.n, 3);
  assert.equal(rp.paragraph, 1);
});

test('路由页面栈：语义父级与站内链接策略（replace / up / push）', () => {
  const shelf = parseRoute('#/');
  const book = parseRoute('#/book/jinpingmei/chongzhen');
  const read1 = parseRoute('#/read/jinpingmei/chongzhen/1');
  const read2 = parseRoute('#/read/jinpingmei/chongzhen/2?p=3');
  const book2 = parseRoute('#/book/jinpingmei/cihua');
  assert.equal(parentHashForRoute(shelf), null);
  assert.equal(parentHashForRoute(book), '#/');
  assert.equal(parentHashForRoute(read1), '#/book/jinpingmei/chongzhen');
  assert.equal(parentHashForRoute(null), null);
  // 同层替换：翻章 / 选段落 / 切版本，不再压历史栈
  assert.equal(routeLinkMode(read1, read2), 'replace');
  assert.equal(routeLinkMode(book, book2), 'replace');
  assert.equal(routeLinkMode(shelf, shelf), 'replace');
  // 回到语义父级
  assert.equal(routeLinkMode(read1, book), 'up');
  assert.equal(routeLinkMode(book, shelf), 'up');
  // 下钻才压栈
  assert.equal(routeLinkMode(shelf, book), 'push');
  assert.equal(routeLinkMode(shelf, read1), 'push');
  assert.equal(routeLinkMode(book, read1), 'push');
  // 找不到的页面离开时替换，不把错误页留在返回栈里
  const missing = parseRoute('#/nope');
  assert.equal(routeLinkMode(missing, shelf), 'replace');
  assert.equal(routeLinkMode(missing, book), 'replace');
});

// ---------- 数据清单 ----------

test('library.json: 多书通用清单，金瓶梅两个版本各 100 回', () => {
  assert.ok(Array.isArray(manifest.books));
  assert.ok(manifest.books.length >= 1);
  for (const b of manifest.books) {
    assert.ok(b.id && b.title);
    assert.ok(b.unit);
    assert.ok(b.type);
    assert.ok(Array.isArray(b.links));
    assert.ok(Array.isArray(b.editions) && b.editions.length >= 1);
    assert.ok(b.editions.filter((e) => e.recommended).length <= 1);
    const edIds = new Set();
    for (const ed of b.editions) {
      assert.ok(!edIds.has(ed.id));
      edIds.add(ed.id);
      assert.equal(ed.chapters.length, ed.chapterCount);
      assert.ok(ed.chapterCount > 0);
      ed.chapters.forEach((c, i) => {
        assert.equal(c.n, i + 1);
        assert.ok(c.label && c.name);
        assert.ok(c.file.endsWith('.md'));
      });
      // 分组按顺序覆盖全部章节
      assert.equal(ed.groups[0].from, 1);
      assert.equal(ed.groups[ed.groups.length - 1].to, ed.chapterCount);
      for (let i = 1; i < ed.groups.length; i++) {
        assert.equal(ed.groups[i].from, ed.groups[i - 1].to + 1);
      }
    }
  }

  assert.ok(jpm);
  assert.equal(jpm.title, '金瓶梅');
  assert.equal(jpm.unit, '回');
  assert.deepEqual(jpm.editions.map((e) => e.id), ['chongzhen', 'cihua']);
  assert.equal(jpm.editions.filter((e) => e.recommended).length, 1);
  for (const ed of jpm.editions) {
    assert.equal(ed.chapterCount, 100);
    assert.equal(ed.chapters.length, 100);
    assert.ok(ed.totalChars > 100000);
    ed.chapters.forEach((c, i) => {
      assert.equal(c.n, i + 1);
      assert.ok(c.label.startsWith('第'));
      assert.ok(c.name.length > 2);
      assert.ok(c.file.startsWith('../金瓶梅/'));
    });
    // 分组连续覆盖 1..100
    assert.deepEqual(ed.groups.map((g) => [g.from, g.to]), [[1, 10], [11, 20], [21, 30], [31, 40], [41, 50], [51, 60], [61, 70], [71, 80], [81, 90], [91, 100]]);
  }
});

test('book.json 自动发现：清单与各书元数据一致', async () => {
  const ROOT = CONTENT;
  const entries = await readdir(ROOT, { withFileTypes: true });
  const metas = [];
  for (const ent of entries) {
    if (!ent.isDirectory() || ent.name.startsWith('.') || ['reader', 'node_modules', 'data', 'links', 'skills'].includes(ent.name)) continue;
    try {
      metas.push(JSON.parse(await readFile(path.join(ROOT, ent.name, 'book.json'), 'utf8')));
    } catch (err) {
      if (err && err.code !== 'ENOENT') throw err;
    }
  }
  assert.ok(metas.length >= 1);
  assert.deepEqual(manifest.books.map((b) => b.id).sort(), metas.map((m) => m.id).sort());
  for (const meta of metas) {
    const mb = manifest.books.find((b) => b.id === meta.id);
    assert.ok(mb);
    assert.equal(mb.title, meta.title);
    assert.equal(mb.unit, meta.unit || '章');
    assert.equal(mb.type, meta.type || 'primary');
    assert.deepEqual(mb.editions.map((e) => e.id), meta.editions.map((e) => e.id));
    assert.ok(Array.isArray(mb.links));
  }
  const meta = metas.find((m) => m.id === 'jinpingmei');
  assert.ok(meta);
  assert.equal(meta.unit, '回');
  assert.ok(meta.links.length >= 2);
  assert.ok(meta.links.some((l) => l.href.includes('README')));
});

test('每个章节文件的 H1 与清单一致', async () => {
  let count = 0;
  let jpmCount = 0;
  for (const book of manifest.books) {
    for (const ed of book.editions) {
      for (const c of ed.chapters) {
        const file = contentPath(c.file);
        await access(file);
        const text = await readFile(file, 'utf8');
        const first = text.split(/\r?\n/, 1)[0];
        assert.equal(first, '# ' + c.label + '\u3000' + c.name);
        count += 1;
        if (book.id === 'jinpingmei') jpmCount += 1;
      }
    }
  }
  assert.ok(count >= 200);
  assert.equal(jpmCount, 200);
});

test('全部章节均可解析出正文段落', async () => {
  for (const book of manifest.books) {
    for (const ed of book.editions) {
      for (const c of ed.chapters) {
        const text = await readFile(contentPath(c.file), 'utf8');
        const parsed = parseChapterMarkdown(text);
        assert.equal(parsed.title, c.label + '\u3000' + c.name);
        assert.ok(parsed.paragraphs.length > 0, c.label + ' 没有段落');
        const joined = parsed.paragraphs.join('\n');
        assert.ok(!joined.includes('[目录]'), c.label + ' 导航泄漏进正文');
        if (book.id === 'jinpingmei') {
          assert.ok(parsed.paragraphs.length > 3, c.label + ' 段落过少');
          assert.ok(!joined.includes('《金瓶梅》崇祯本（绣像本） · 第'), c.label + ' 页眉泄漏进正文');
          assert.ok(joined.length > 1000, c.label + ' 正文过短');
        }
      }
    }
  }
});

test('parseChapterMarkdown: 摘录 崇祯本第一回', async () => {
  const ed = jpm.editions.find((e) => e.id === 'chongzhen');
  const c = ed.chapters[0];
  const parsed = parseChapterMarkdown(await readFile(contentPath(c.file), 'utf8'));
  assert.equal(parsed.title, '第一回\u3000西门庆热结十弟兄\u3000武二郎冷遇亲哥嫂');
  assert.equal(parsed.paragraphs[0], '诗曰：');
  assert.ok(parsed.paragraphs.some((p) => p.includes('西门庆')));
  assert.ok(parsed.paragraphs.some((p) => p.includes('二八佳人体似酥')));
});

test('parseChapterMarkdown: 容错', () => {
  assert.deepEqual(parseChapterMarkdown(''), { title: '', paragraphs: [] });
  assert.deepEqual(parseChapterMarkdown('just text'), { title: '', paragraphs: ['just text'] });
  const p = parseChapterMarkdown('# T\n\n> quote\n\nline1\n\nline2\n\n---\n\n[目录](x)');
  assert.equal(p.title, 'T');
  assert.deepEqual(p.paragraphs, ['line1', 'line2']);
});

test('白话译文：与原文逐段对应（当前已收录章节）', async () => {
  let checked = 0;
  for (const book of manifest.books) {
    for (const ed of book.editions) {
      for (const c of ed.chapters) {
        if (!c.plainFile) continue;
        const orig = parseChapterMarkdown(await readFile(contentPath(c.file), 'utf8'));
        const plain = parseChapterMarkdown(await readFile(contentPath(c.plainFile), 'utf8'));
        assert.equal(plain.title, orig.title, c.label + ' 标题不一致');
        assert.equal(plain.paragraphs.length, orig.paragraphs.length, c.label + ' 段落数不一致');
        assert.ok(plain.paragraphs.every((p) => p.trim().length > 0), c.label + ' 有空段落');
        const plainChars = plain.paragraphs.join('').length;
        // 红楼梦的底本夹有脂批，白话只译正文、不译批语，比较时先去掉【…】批语
        const origChars = orig.paragraphs.join('').replace(/【[^】]*】/g, '').length;
        assert.ok(plainChars > origChars * 0.8, c.label + ' 译文过短，疑似删节');
        checked += 1;
      }
    }
  }
  const cz = jpm.editions.find((e) => e.id === 'chongzhen');
  const cihua = jpm.editions.find((e) => e.id === 'cihua');
  assert.equal(cz.chapters[0].n, 1);
  assert.ok(cz.chapters[0].plainFile && cz.chapters[0].plainFile.includes('白话'));
  assert.equal(cz.chapters.filter((c) => c.plainFile).length, 100, '崇祯本 100 回都应有白话译文');
  assert.ok(cz.chapters.every((c) => !c.plainFile || c.plainFile.includes('白话/')));
  assert.ok(cihua.chapters.every((c) => !c.plainFile), '词话本暂未翻译');
  assert.ok(checked >= 100);
});

test('跨书关联：关系已解析，原文锚点可匹配，目标章节存在', async () => {
  const relData = JSON.parse(await readFile(RELATIONS_PATH, 'utf8'));
  assert.ok(Array.isArray(relData.relations));
  assert.ok(relData.relations.length >= 1);
  const ids = new Set();
  const paraCache = new Map();
  for (const rel of relData.relations) {
    assert.ok(rel.id && !ids.has(rel.id));
    ids.add(rel.id);
    assert.ok(rel.label);
    for (const side of ['source', 'target']) {
      const ep = rel[side];
      assert.ok(ep && ep.bookId && ep.editionId);
      const book = manifest.books.find((b) => b.id === ep.bookId);
      assert.ok(book, rel.id + ' ' + side + ' 书不存在');
      const ed = book.editions.find((e) => e.id === ep.editionId);
      assert.ok(ed, rel.id + ' ' + side + ' 版本不存在');
      const ch = ed.chapters.find((c) => c.n === ep.chapter);
      assert.ok(ch, rel.id + ' ' + side + ' 章节不存在');
      const cacheKey = ep.bookId + ':' + ep.editionId + ':' + ep.chapter;
      let paras = paraCache.get(cacheKey);
      if (!paras) {
        paras = parseChapterMarkdown(await readFile(contentPath(ch.file), 'utf8')).paragraphs;
        paraCache.set(cacheKey, paras);
      }
      assert.ok(Number.isInteger(ep.paragraph) && ep.paragraph >= 0 && ep.paragraph < paras.length);
      assert.equal(ep.text, paras[ep.paragraph], rel.id + ' ' + side + ' 关联段落全文应与原文一致');
      if (ep.exact != null) {
        assert.ok(Number.isInteger(ep.start) && Number.isInteger(ep.end));
        assert.equal(paras[ep.paragraph].slice(ep.start, ep.end), ep.exact);
      }
    }
  }
  const daodu = manifest.books.find((b) => b.id === 'jinpingmei-daodu');
  assert.ok(daodu, '导读应作为独立书被自动发现');
  assert.equal(daodu.type, 'commentary');
  assert.ok(daodu.about.includes('jinpingmei'));
  assert.ok(relData.relations.some((r) => r.source.bookId === 'jinpingmei' && r.target.bookId === 'jinpingmei-daodu'));
});

// ---------- 状态 ----------

test('state: 空状态与默认设置', () => {
  const s = emptyState();
  assert.deepEqual(s.settings, DEFAULT_SETTINGS);
  assert.deepEqual(s.progress, {});
  assert.equal(s.last, null);
});

test('state: 保存 / 读取 / 坏数据降级', () => {
  const storage = mockStorage();
  const s = emptyState();
  recordPosition(s, 'jinpingmei', 'chongzhen', 5, 0.42);
  markRead(s, 'jinpingmei', 'chongzhen', 1);
  saveState(s, storage);
  const loaded = loadState(storage);
  assert.deepEqual(loaded.settings, DEFAULT_SETTINGS);
  assert.equal(loaded.last.chapter, 5);
  assert.equal(getPosition(loaded, 'jinpingmei', 'chongzhen', 5), 0.42);
  assert.equal(readCount(loaded, 'jinpingmei', 'chongzhen'), 1);

  storage.setItem('books-zh:reader:v1', '{broken json');
  assert.deepEqual(loadState(storage), emptyState());

  const bad = normalizeState({
    settings: { theme: 'weird', fontSize: 999, lineHeight: 9, fontFamily: 'x' },
    progress: { 'a:b': { read: [2, 2, -1, 'x'], positions: { 2: 5, bad: 1 } } },
    last: { bookId: 'a', editionId: 'b', chapter: 'x' },
  });
  assert.equal(bad.settings.theme, DEFAULT_SETTINGS.theme);
  assert.equal(bad.settings.fontSize, FONT_SIZE_MAX);
  assert.equal(bad.settings.lineHeight, DEFAULT_SETTINGS.lineHeight);
  assert.deepEqual(bad.progress['a:b'].read, [2]);
  assert.equal(bad.progress['a:b'].positions[2], 1);
  assert.equal(bad.last, null);
});

test('state: 进度读写 / 标记已读 / 取消已读', () => {
  const s = emptyState();
  recordPosition(s, 'jinpingmei', 'chongzhen', 3, 0.5);
  assert.deepEqual(s.last, { bookId: 'jinpingmei', editionId: 'chongzhen', chapter: 3 });
  assert.equal(getProgress(s, 'jinpingmei', 'chongzhen').positions[3], 0.5);

  markRead(s, 'jinpingmei', 'chongzhen', 3);
  markRead(s, 'jinpingmei', 'chongzhen', 3);
  assert.equal(readCount(s, 'jinpingmei', 'chongzhen'), 1);
  assert.equal(isRead(s, 'jinpingmei', 'chongzhen', 3), true);
  assert.equal(isRead(s, 'jinpingmei', 'cihua', 3), false);

  markUnread(s, 'jinpingmei', 'chongzhen', 3);
  assert.equal(readCount(s, 'jinpingmei', 'chongzhen'), 0);

  assert.equal(progressKey('a', 'b'), 'a:b');
  assert.equal(getLastLocation(s).chapter, 3);
});

test('state: 字号边界被夹在范围内', () => {
  const s = normalizeState({ settings: { fontSize: FONT_SIZE_MIN - 100 } });
  assert.equal(s.settings.fontSize, FONT_SIZE_MIN);
  const s2 = normalizeState({ settings: { fontSize: FONT_SIZE_MAX + 100 } });
  assert.equal(s2.settings.fontSize, FONT_SIZE_MAX);
});

test('state: 朗读设置默认值、持久化与非法值降级', () => {
  assert.equal(DEFAULT_SETTINGS.ttsRate, 1);
  assert.equal(DEFAULT_SETTINGS.ttsVoice, '');
  assert.deepEqual(TTS_RATES, [1, 1.25, 1.5, 1.75, 2]);
  assert.ok(!TTS_RATES.includes(0.75));

  const storage = mockStorage();
  const s = emptyState();
  s.settings.ttsRate = 1.5;
  s.settings.ttsVoice = 'Ting-Ting';
  saveState(s, storage);
  const loaded = loadState(storage);
  assert.equal(loaded.settings.ttsRate, 1.5);
  assert.equal(loaded.settings.ttsVoice, 'Ting-Ting');

  const bad = normalizeState({ settings: { ttsRate: 9, ttsVoice: 123 } });
  assert.equal(bad.settings.ttsRate, DEFAULT_SETTINGS.ttsRate);
  assert.equal(bad.settings.ttsVoice, DEFAULT_SETTINGS.ttsVoice);

  // 已去掉的 0.75 倍旧设置回落到默认 1 倍；1.75 倍新档位可用
  assert.equal(normalizeState({ settings: { ttsRate: 0.75 } }).settings.ttsRate, 1);
  assert.equal(normalizeState({ settings: { ttsRate: 1.75 } }).settings.ttsRate, 1.75);

  // 老版本只存了基础设置时也能正常升级
  const old = normalizeState({ settings: { theme: 'night', fontSize: 20 } });
  assert.equal(old.settings.theme, 'night');
  assert.equal(old.settings.ttsRate, 1);
  assert.equal(old.settings.ttsVoice, '');
  assert.equal(old.settings.textMode, 'original');
});

test('state: 文本版本（原文 / 白话 / 对照）设置持久化与非法值降级', () => {
  assert.equal(DEFAULT_SETTINGS.textMode, 'original');
  assert.deepEqual(TEXT_MODES, ['original', 'plain', 'parallel']);

  const storage = mockStorage();
  const s = emptyState();
  s.settings.textMode = 'parallel';
  saveState(s, storage);
  assert.equal(loadState(storage).settings.textMode, 'parallel');

  const bad = normalizeState({ settings: { textMode: 'weird' } });
  assert.equal(bad.settings.textMode, 'original');
});

test('state: 书签列表 / 添加去重 / 删除 / 持久化', () => {
  assert.deepEqual(emptyState().bookmarks, []);
  const s = emptyState();
  const b1 = addBookmark(s, { bookId: 'hongloumeng', editionId: 'huijiao', chapter: 3, paragraph: 5, text: '  葬花  \n 吟 ', createdAt: 100 });
  const b2 = addBookmark(s, { bookId: 'hongloumeng', editionId: 'huijiao', chapter: 1, paragraph: 2, text: '好了歌', createdAt: 200 });
  const b3 = addBookmark(s, { bookId: 'jinpingmei', editionId: 'chongzhen', chapter: 1, paragraph: 0, text: '前言', createdAt: 300 });
  assert.ok(b1 && b2 && b3);
  assert.equal(b1.text, '葬花 吟');
  assert.equal(s.bookmarks.length, 3);

  // 同一位置再次添加只更新摘要，不重复
  addBookmark(s, { bookId: 'hongloumeng', editionId: 'huijiao', chapter: 3, paragraph: 5, text: '新的摘要', createdAt: 400 });
  assert.equal(s.bookmarks.length, 3);
  const hl = listBookmarks(s, 'hongloumeng', 'huijiao');
  // 按章回、段落排序
  assert.deepEqual(hl.map((b) => [b.chapter, b.paragraph]), [[1, 2], [3, 5]]);
  assert.equal(hl[1].text, '新的摘要');
  assert.equal(listBookmarks(s, 'jinpingmei', 'chongzhen').length, 1);
  assert.equal(listBookmarks(s, 'jinpingmei', 'cihua').length, 0);

  // 非法书签被丢弃
  assert.equal(addBookmark(s, { bookId: 'x', editionId: 'y', chapter: 0, paragraph: 0 }), null);
  assert.equal(addBookmark(s, { bookId: 'x', editionId: 'y', chapter: 1, paragraph: -1 }), null);
  const norm = normalizeState({ bookmarks: [{ bookId: 'a', editionId: 'b', chapter: 2, paragraph: 3 }, { bookId: 'a' }, 'x'] });
  assert.equal(norm.bookmarks.length, 1);
  assert.equal(bookmarkKey(norm.bookmarks[0]), 'a:b:2:3');

  const storage = mockStorage();
  saveState(s, storage);
  const loaded = loadState(storage);
  assert.equal(loaded.bookmarks.length, 3);
  assert.equal(removeBookmark(loaded, bookmarkKey(b2)), true);
  assert.equal(removeBookmark(loaded, 'missing'), false);
  assert.equal(loaded.bookmarks.length, 2);
});

test('state: 备份导出 / 校验 / 导入合并（不覆盖本机设置与已有继续阅读）', () => {
  const a = emptyState();
  a.settings.theme = 'night';
  a.settings.fontSize = 22;
  a.offline['hongloumeng:huijiao'] = 123;
  markRead(a, 'hongloumeng', 'huijiao', 1);
  markRead(a, 'hongloumeng', 'huijiao', 2);
  recordPosition(a, 'hongloumeng', 'huijiao', 2, 0.25);
  addBookmark(a, { bookId: 'hongloumeng', editionId: 'huijiao', chapter: 2, paragraph: 4, text: '甲', createdAt: 10 });

  // 备份里不含外观设置与离线缓存，带格式与版本号
  const backup = buildBackup(a, Date.UTC(2026, 11, 18, 12, 0, 0));
  assert.equal(backup.format, BACKUP_FORMAT);
  assert.equal(backup.version, 2);
  assert.equal(backup.exportedAt, '2026-12-18T12:00:00.000Z');
  assert.deepEqual(backup.progress['hongloumeng:huijiao'].read, [1, 2]);
  assert.equal(backup.bookmarks.length, 1);
  assert.equal('settings' in backup, false);
  assert.equal('offline' in backup, false);
  assert.equal(parseBackup(JSON.stringify(backup)).bookmarks.length, 1, 'JSON 往返后仍可解析');

  // 非法输入
  assert.throws(() => parseBackup('{bad'), /JSON/);
  assert.throws(() => parseBackup({ format: 'other' }), /不是/);
  assert.throws(() => parseBackup({ format: BACKUP_FORMAT, version: 3 }), /版本/);

  // 另一台设备：已有自己的设置、已读与书签
  const b = emptyState();
  b.settings.theme = 'paper';
  b.settings.fontSize = 16;
  markRead(b, 'hongloumeng', 'huijiao', 2);
  markRead(b, 'hongloumeng', 'huijiao', 3);
  recordPosition(b, 'hongloumeng', 'huijiao', 2, 0.8); // 本机位置更新
  recordPosition(b, 'hongloumeng', 'huijiao', 4, 0.5);
  addBookmark(b, { bookId: 'hongloumeng', editionId: 'huijiao', chapter: 2, paragraph: 4, text: '甲', createdAt: 10 });
  addBookmark(b, { bookId: 'hongloumeng', editionId: 'huijiao', chapter: 5, paragraph: 1, text: '本机', createdAt: 20 });
  const curUpdatedAt = getProgress(b, 'hongloumeng', 'huijiao').updatedAt;

  const stats = applyBackup(b, backup);
  assert.equal(stats.addedRead, 1, '补上第 1 回，不重复第 2 回');
  assert.equal(stats.addedBookmarks, 0, '相同位置的书签去重');
  assert.deepEqual(getProgress(b, 'hongloumeng', 'huijiao').read, [1, 2, 3]);
  // 本机该书记录更新：保留本机位置，缺失章节（第 1 回无）不受影响
  assert.equal(getPosition(b, 'hongloumeng', 'huijiao', 2), 0.8);
  assert.equal(getPosition(b, 'hongloumeng', 'huijiao', 4), 0.5);
  assert.ok(getProgress(b, 'hongloumeng', 'huijiao').updatedAt >= curUpdatedAt);
  // 本机外观设置与已有 last 不被覆盖
  assert.equal(b.settings.theme, 'paper');
  assert.equal(b.settings.fontSize, 16);
  assert.deepEqual(b.last, { bookId: 'hongloumeng', editionId: 'huijiao', chapter: 4 });
  assert.equal(b.bookmarks.length, 2);

  // 全新设备导入：拿到已读、阅读位置、书签与继续阅读位置
  const c = emptyState();
  const statsC = applyBackup(c, backup);
  assert.equal(statsC.addedRead, 2);
  assert.equal(statsC.addedBookmarks, 1);
  assert.deepEqual(getProgress(c, 'hongloumeng', 'huijiao').read, [1, 2]);
  assert.equal(getPosition(c, 'hongloumeng', 'huijiao', 2), 0.25);
  assert.deepEqual(c.last, { bookId: 'hongloumeng', editionId: 'huijiao', chapter: 2 });
  assert.equal(c.settings.theme, DEFAULT_SETTINGS.theme);

  // 导入更新的备份时，阅读位置按较新的备份覆盖
  const newer = emptyState();
  markRead(newer, 'hongloumeng', 'huijiao', 2);
  recordPosition(newer, 'hongloumeng', 'huijiao', 2, 0.9);
  applyBackup(c, buildBackup(newer, Date.now() + 60000));
  assert.equal(getPosition(c, 'hongloumeng', 'huijiao', 2), 0.9);
});

test('朗读跳过脂批：红楼梦正文可去掉全部【…】批语，金瓶梅曲牌保留', async () => {
  const hlm = manifest.books.find((b) => b.id === 'hongloumeng');
  const ed = hlm.editions[0];
  let checked = 0;
  for (const c of ed.chapters) {
    const parsed = parseChapterMarkdown(await readFile(contentPath(c.file), 'utf8'));
    for (const para of parsed.paragraphs) {
      if (!para.includes('【')) continue;
      checked += 1;
      const speech = normalizeSpeechText(para);
      assert.ok(!/[【】]/.test(speech), c.label + ' 仍残留批语标记');
    }
  }
  assert.ok(checked > 500, '应实际检查到大量带脂批的段落');

  const jpmChapter = jpm.editions[0].chapters.find((c) => c.n === 11);
  const jpmText = parseChapterMarkdown(await readFile(contentPath(jpmChapter.file), 'utf8')).paragraphs.join('\n');
  assert.ok(jpmText.includes('【驻云飞】'));
  assert.ok(normalizeSpeechText(jpmText).includes('【驻云飞】'), '曲牌名不能当批语删掉');
});

// ---------- 静态入口完整性 ----------

test('PWA 入口文件齐全', async () => {
  const files = [
    'index.html', 'style.css', 'app.js', 'manifest.webmanifest', 'sw.js', 'server.mjs',
    'lib/router.js', 'lib/state.js', 'lib/markdown.js', 'lib/tts.js', 'lib/tts-native.js', 'lib/host-bridge.js', 'lib/selection-bar.js', 'lib/annotation-list.js', 'lib/selection-menu.js',
    'host/dsh-base.css', 'host/dsh-final.css', 'host/dsh-embed.js', 'host-manifest.json', 'theme-ios.css',
    'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png',
  ];
  for (const f of files) await access(path.join(READER, f));
  await access(MANIFEST_PATH);
  const html = await readFile(path.join(READER, 'index.html'), 'utf8');
  assert.match(html, /<link rel="manifest" href="manifest.webmanifest">/);
  assert.match(html, /<script type="module" src="\.\/app\.js(\?[^"]*)?"><\/script>/);
  const mf = JSON.parse(await readFile(path.join(READER, 'manifest.webmanifest'), 'utf8'));
  assert.equal(mf.display, 'standalone');
  assert.ok(mf.icons.length >= 2);
  for (const i of mf.icons) await access(path.join(READER, i.src));
});

test('Service Worker 预缓存清单中的文件都存在', async () => {
  const swText = await readFile(path.join(READER, 'sw.js'), 'utf8');
  const m = /const SHELL_URLS = \[([\s\S]*?)\];/.exec(swText);
  assert.ok(m, '没找到 SHELL_URLS');
  const urls = [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
  assert.ok(urls.length >= 10);
  for (const u of urls) {
    const rel = u === './' ? 'index.html' : u.replace(/^\.\//, '');
    if (rel.startsWith('data/')) await access(path.join(CONTENT, rel));
    else await access(path.join(READER, rel));
  }
  assert.ok(swText.includes('books-zh-chapters-v2'));
  const appText = await readFile(path.join(READER, 'app.js'), 'utf8');
  assert.ok(appText.includes('books-zh-chapters-v2'));
});
}
