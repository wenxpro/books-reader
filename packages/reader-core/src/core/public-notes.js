// 公共笔记（books-notes 发布包）：清单/按书包加载、正文公共层数据、抄入我的笔记、广场数据。
// 公共层只读，不写入 state.annotations；抄入后才成为普通本地条目（笔记末尾保留出处行）。
import { reactive } from 'vue';
import { app, updateSettings, persist } from './app-state.js';
import { showToast, openSheet } from './ui.js';
import { fetchGzJson } from '../../lib/fetch-gz.js';
import {
  normalizePublicNotesScope, normalizeHighlightColor, addAnnotation, addBookmark, listAnnotations, newAnnotationId,
} from '../../lib/state.js';
import {
  normalizePublicPack, publicRenderMarks, publicAnnotationsAtAnchor, copyInNote, flattenPublicPack,
} from '../../lib/public-notes.js';

export const PUBLIC_NOTES_MANIFEST_URL = '../data/public-notes/manifest.json';
const PUBLIC_NOTES_PACK_BASE = '../data/public-notes/';

export const publicNotes = reactive({
  manifest: null,
  manifestState: 'idle', // idle | loading | ready | missing | error
  manifestError: '',
  books: {}, // `${bookId}@${scope}` -> { state, scope, pack, error }
});

let manifestPromise = null;

function entryKey(bookId, scope) {
  return bookId + '@' + scope;
}

export function publicNotesScope() {
  return normalizePublicNotesScope(app.state.settings.publicNotes);
}

export function setPublicNotesScope(value) {
  updateSettings({ publicNotes: normalizePublicNotesScope(value) });
}

export function ensurePublicNotesManifest() {
  if (publicNotes.manifestState === 'ready') return Promise.resolve(publicNotes.manifest);
  if (manifestPromise) return manifestPromise;
  publicNotes.manifestState = 'loading';
  publicNotes.manifestError = '';
  manifestPromise = fetch(PUBLIC_NOTES_MANIFEST_URL, { cache: 'no-cache' }).then(function (res) {
    if (res.status === 404) return null;
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }).then(function (data) {
    if (data == null) {
      publicNotes.manifestState = 'missing';
      return null;
    }
    if (data.schemaVersion !== 1 || !data.books || typeof data.books !== 'object' || Array.isArray(data.books)) {
      throw new Error('公共笔记清单格式不对');
    }
    publicNotes.manifest = data;
    publicNotes.manifestState = 'ready';
    return data;
  }).catch(function (err) {
    publicNotes.manifestState = 'error';
    publicNotes.manifestError = err && err.message ? err.message : String(err);
    return null;
  }).then(function (data) {
    manifestPromise = null;
    return data;
  });
  return manifestPromise;
}

export function ensureBookPublicNotes(bookId, requestedScope) {
  const scope = normalizePublicNotesScope(requestedScope || publicNotesScope());
  if (!bookId || scope === 'off') return;
  const key = entryKey(bookId, scope);
  const existing = publicNotes.books[key];
  if (existing && (existing.state === 'loading' || existing.state === 'ready' || existing.state === 'missing')) return;
  publicNotes.books[key] = { state: 'loading', scope: scope, pack: null, error: '' };
  ensurePublicNotesManifest().then(function (manifest) {
    if (!manifest) {
      publicNotes.books[key] = {
        state: publicNotes.manifestState === 'missing' ? 'missing' : 'error',
        scope: scope, pack: null, error: publicNotes.manifestError || '',
      };
      return null;
    }
    const entry = manifest.books[bookId];
    const file = entry ? (scope === 'all' ? entry.annotations : entry.curatedAnnotations) : '';
    if (typeof file !== 'string' || !file) {
      publicNotes.books[key] = { state: 'missing', scope: scope, pack: null, error: '' };
      return null;
    }
    return fetchGzJson(PUBLIC_NOTES_PACK_BASE + file).then(function (raw) {
      publicNotes.books[key] = { state: 'ready', scope: scope, pack: normalizePublicPack(raw), error: '' };
    }).catch(function (err) {
      publicNotes.books[key] = {
        state: 'error', scope: scope, pack: null, error: err && err.message ? err.message : String(err),
      };
    });
  });
}

/** 当前章节正文公共层渲染描述（设置关闭 / 未加载时返回空数组）。 */
export function publicChapterMarks(bookId, editionId, chapter) {
  const scope = publicNotesScope();
  if (scope === 'off') return [];
  const entry = publicNotes.books[entryKey(bookId, scope)];
  if (!entry || entry.state !== 'ready' || !entry.pack) return [];
  return publicRenderMarks(entry.pack, bookId, editionId, chapter);
}

/** 进入阅读页或切换公共笔记设置后调用：按当前 scope 准备这本书的包。 */
export function preparePublicNotesForBook(bookId) {
  const scope = publicNotesScope();
  if (scope === 'off' || !bookId) return;
  ensureBookPublicNotes(bookId, scope);
}

/** 某个锚点下的公共条目（正文点公共划线时打开面板）。 */
export function publicAnchorEntries(anchorKey) {
  const scope = publicNotesScope();
  if (scope === 'off' || !anchorKey) return [];
  const bookId = String(anchorKey).split('|')[0];
  const entry = publicNotes.books[entryKey(bookId, scope)];
  if (!entry || entry.state !== 'ready' || !entry.pack) return [];
  return publicAnnotationsAtAnchor(entry.pack, anchorKey);
}

export function openPublicNoteSheet(anchorKey) {
  if (!anchorKey) return;
  openSheet('public-note', { anchorKey: anchorKey });
}

// ---------- 抄入我的笔记（本地动作，不回流公共仓） ----------

export function copyPublicAnnotationToMine(entry) {
  if (!entry || !entry.id) return null;
  const existing = listAnnotations(app.state, entry.bookId, entry.editionId).find(function (a) {
    return a.chapter === entry.chapter && a.paragraph === entry.paragraph &&
      a.start === entry.start && a.end === entry.end;
  });
  if (existing) {
    showToast('这里已有我的划线 · 点此查看', function () {
      openSheet('hl-actions', { annotationId: existing.id });
    }, 4000);
    return existing;
  }
  const saved = addAnnotation(app.state, {
    id: newAnnotationId(),
    bookId: entry.bookId,
    editionId: entry.editionId,
    chapter: entry.chapter,
    paragraph: entry.paragraph,
    start: entry.start,
    end: entry.end,
    exact: entry.exact,
    note: copyInNote(entry.note, entry.contributor),
    color: normalizeHighlightColor(entry.color),
  });
  if (!saved) return null;
  persist();
  showToast('已抄入我的笔记 · 点此查看', function () {
    openSheet('hl-actions', { annotationId: saved.id });
  }, 5000);
  return saved;
}

export function copyPublicBookmarkToMine(entry) {
  if (!entry) return null;
  const saved = addBookmark(app.state, {
    bookId: entry.bookId,
    editionId: entry.editionId,
    chapter: entry.chapter,
    paragraph: entry.paragraph,
    text: entry.text || '公共书签',
  });
  if (!saved) return null;
  persist();
  showToast('已抄入书签');
  return saved;
}

// ---------- 广场（全部书籍公共笔记浏览） ----------

export function plazaEntries(scope) {
  const s = normalizePublicNotesScope(scope);
  if (s === 'off' || !publicNotes.manifest || !publicNotes.manifest.books) return [];
  const out = [];
  for (const bookId of Object.keys(publicNotes.manifest.books)) {
    const entry = publicNotes.books[entryKey(bookId, s)];
    if (!entry || entry.state !== 'ready' || !entry.pack) continue;
    flattenPublicPack(entry.pack, bookId).forEach(function (item) { out.push(item); });
  }
  return out;
}

export function ensurePlazaLoaded(scope) {
  const s = normalizePublicNotesScope(scope);
  if (s === 'off') return;
  ensurePublicNotesManifest().then(function (manifest) {
    if (!manifest) return;
    for (const bookId of Object.keys(manifest.books)) ensureBookPublicNotes(bookId, s);
  });
}
