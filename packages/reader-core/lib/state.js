// state.js — 阅读进度、书签、笔记/划线与设置的本地持久化（localStorage）。
// 状态结构：
// {
//   settings: { theme, fontSize, lineHeight, fontFamily, ttsRate, ttsVoice, textMode },
//   progress: { "<bookId>:<editionId>": { read: [1,2], positions: { "1": 0.42 }, updatedAt } },
//   last: { bookId, editionId, chapter } | null,
//   offline: { "<bookId>:<editionId>": timestamp },
//   bookmarks: [{ bookId, editionId, chapter, paragraph, text, createdAt }],
//   annotations: [{ id, bookId, editionId, chapter, paragraph, start, end, exact, note, color, createdAt, updatedAt, groupId? }]
//     color：划线颜色分类（amber / rose / sage / sky / lilac，旧记录缺省按 amber）
//     groupId 可选：跨段划线按段落拆成多条时用于关联整组（旧记录没有该字段）
// }

export const STORAGE_KEY = 'books-zh:reader:v1';
export const BACKUP_FORMAT = 'books-zh-backup';
export const BACKUP_VERSION = 2;

export const DEFAULT_SETTINGS = Object.freeze({
  theme: 'paper',
  fontSize: 18,
  lineHeight: 1.9,
  fontFamily: 'serif',
  ttsRate: 1,
  ttsVoice: '',
  textMode: 'original',
  publicNotes: 'off',
});

export const PUBLIC_NOTES_SCOPES = ['off', 'curated', 'all'];
export function normalizePublicNotesScope(value) {
  return PUBLIC_NOTES_SCOPES.includes(value) ? value : 'off';
}

export const HIGHLIGHT_COLORS = ['amber', 'rose', 'sage', 'sky', 'lilac'];
export const DEFAULT_HIGHLIGHT_COLOR = 'amber';
export function normalizeHighlightColor(value) {
  return HIGHLIGHT_COLORS.includes(value) ? value : DEFAULT_HIGHLIGHT_COLOR;
}

export const FONT_SIZE_MIN = 15;
export const FONT_SIZE_MAX = 26;
export const LINE_HEIGHTS = [1.7, 1.9, 2.1];
export const THEMES = ['paper', 'white', 'night'];
export const FONT_FAMILIES = ['serif', 'sans'];
export const TTS_RATES = [1, 1.25, 1.5, 1.75, 2];
export const TEXT_MODES = ['original', 'plain', 'parallel'];

export function progressKey(bookId, editionId) {
  return bookId + ':' + editionId;
}

export function emptyState() {
  return { settings: { ...DEFAULT_SETTINGS }, progress: {}, last: null, offline: {}, bookmarks: [], annotations: [] };
}

function clampNumber(value, lo, hi, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(hi, Math.max(lo, n));
}

function normalizeProgressEntry(raw) {
  const read = Array.isArray(raw && raw.read)
    ? Array.from(new Set(raw.read.filter((n) => Number.isInteger(n) && n >= 1))).sort((a, b) => a - b)
    : [];
  const positions = {};
  if (raw && raw.positions && typeof raw.positions === 'object') {
    for (const [k, v] of Object.entries(raw.positions)) {
      const n = Number(k);
      const ratio = Number(v);
      if (Number.isInteger(n) && n >= 1 && Number.isFinite(ratio)) {
        positions[n] = Math.min(1, Math.max(0, ratio));
      }
    }
  }
  return {
    read,
    positions,
    updatedAt: Number.isFinite(raw && raw.updatedAt) ? raw.updatedAt : 0,
  };
}

export function bookmarkKey(b) {
  return b.bookId + ':' + b.editionId + ':' + b.chapter + ':' + b.paragraph;
}

function normalizeBookmark(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const bookId = typeof raw.bookId === 'string' ? raw.bookId.trim() : '';
  const editionId = typeof raw.editionId === 'string' ? raw.editionId.trim() : '';
  const chapter = Number(raw.chapter);
  const paragraph = Number(raw.paragraph);
  if (!bookId || !editionId || !Number.isInteger(chapter) || chapter < 1 || !Number.isInteger(paragraph) || paragraph < 0) {
    return null;
  }
  const text = typeof raw.text === 'string' ? raw.text.replace(/\s+/g, ' ').trim().slice(0, 120) : '';
  return {
    bookId,
    editionId,
    chapter,
    paragraph,
    text,
    createdAt: Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : 0,
  };
}

function compareBookmarksNewestFirst(a, b) {
  return (b.createdAt - a.createdAt) || bookmarkKey(a).localeCompare(bookmarkKey(b));
}

function normalizeAnnotation(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' ? raw.id.trim().slice(0, 80) : '';
  const bookId = typeof raw.bookId === 'string' ? raw.bookId.trim() : '';
  const editionId = typeof raw.editionId === 'string' ? raw.editionId.trim() : '';
  const chapter = Number(raw.chapter);
  const paragraph = Number(raw.paragraph);
  const start = Number(raw.start);
  const end = Number(raw.end);
  const exact = typeof raw.exact === 'string' ? raw.exact.slice(0, 1000) : '';
  const createdAt = Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : 0;
  const updatedAt = Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : createdAt;
  if (!id || !bookId || !editionId) return null;
  if (!Number.isInteger(chapter) || chapter < 1) return null;
  if (!Number.isInteger(paragraph) || paragraph < 0) return null;
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start) return null;
  if (!exact.trim()) return null;
  const note = typeof raw.note === 'string' ? raw.note.trim().slice(0, 4000) : '';
  // 划线颜色分类：旧记录 / 缺省 / 未知值统一按 amber
  const color = normalizeHighlightColor(raw.color);
  // 跨段划线按段落拆成多条记录，用同一个可选 groupId 关联；旧记录没有该字段，保持原样。
  const groupId = typeof raw.groupId === 'string' ? raw.groupId.trim().slice(0, 80) : '';
  const out = { id, bookId, editionId, chapter, paragraph, start, end, exact, note, color, createdAt, updatedAt };
  if (groupId) out.groupId = groupId;
  return out;
}

export function normalizeState(raw) {
  const base = emptyState();
  if (!raw || typeof raw !== 'object') return base;

  const s = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
  base.settings = {
    theme: THEMES.includes(s.theme) ? s.theme : DEFAULT_SETTINGS.theme,
    fontSize: clampNumber(s.fontSize, FONT_SIZE_MIN, FONT_SIZE_MAX, DEFAULT_SETTINGS.fontSize),
    lineHeight: LINE_HEIGHTS.includes(Number(s.lineHeight)) ? Number(s.lineHeight) : DEFAULT_SETTINGS.lineHeight,
    fontFamily: FONT_FAMILIES.includes(s.fontFamily) ? s.fontFamily : DEFAULT_SETTINGS.fontFamily,
    ttsRate: TTS_RATES.includes(Number(s.ttsRate)) ? Number(s.ttsRate) : DEFAULT_SETTINGS.ttsRate,
    ttsVoice: typeof s.ttsVoice === 'string' ? s.ttsVoice.slice(0, 200) : DEFAULT_SETTINGS.ttsVoice,
    textMode: TEXT_MODES.includes(s.textMode) ? s.textMode : DEFAULT_SETTINGS.textMode,
    publicNotes: normalizePublicNotesScope(s.publicNotes),
  };

  if (raw.progress && typeof raw.progress === 'object') {
    for (const [key, entry] of Object.entries(raw.progress)) {
      base.progress[key] = normalizeProgressEntry(entry);
    }
  }

  if (raw.last && typeof raw.last === 'object' && raw.last.bookId && raw.last.editionId) {
    const chapter = Number(raw.last.chapter);
    if (Number.isInteger(chapter) && chapter >= 1) {
      base.last = { bookId: String(raw.last.bookId), editionId: String(raw.last.editionId), chapter };
    }
  }

  if (raw.offline && typeof raw.offline === 'object') {
    for (const [key, ts] of Object.entries(raw.offline)) {
      if (Number.isFinite(ts)) base.offline[key] = ts;
    }
  }

  if (Array.isArray(raw.bookmarks)) {
    const seen = new Set();
    for (const item of raw.bookmarks) {
      const b = normalizeBookmark(item);
      if (!b) continue;
      const key = bookmarkKey(b);
      if (seen.has(key)) continue;
      seen.add(key);
      base.bookmarks.push(b);
    }
    base.bookmarks.sort(compareBookmarksNewestFirst);
  }

  if (Array.isArray(raw.annotations)) {
    const seen = new Set();
    for (const item of raw.annotations) {
      const a = normalizeAnnotation(item);
      if (!a || seen.has(a.id)) continue;
      seen.add(a.id);
      base.annotations.push(a);
    }
  }

  return base;
}

export function loadState(storage) {
  try {
    const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    if (!store) return emptyState();
    const raw = store.getItem(STORAGE_KEY);
    if (!raw) return emptyState();
    return normalizeState(JSON.parse(raw));
  } catch {
    return emptyState();
  }
}

export function saveState(state, storage) {
  try {
    const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    if (store) store.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function ensureProgress(state, bookId, editionId) {
  const key = progressKey(bookId, editionId);
  if (!state.progress[key]) state.progress[key] = { read: [], positions: {}, updatedAt: 0 };
  return state.progress[key];
}

export function getProgress(state, bookId, editionId) {
  const key = progressKey(bookId, editionId);
  return state.progress[key] || { read: [], positions: {}, updatedAt: 0 };
}

export function readCount(state, bookId, editionId) {
  return getProgress(state, bookId, editionId).read.length;
}

export function isRead(state, bookId, editionId, n) {
  return getProgress(state, bookId, editionId).read.includes(n);
}

export function markRead(state, bookId, editionId, n) {
  const p = ensureProgress(state, bookId, editionId);
  if (!p.read.includes(n)) p.read.push(n);
  p.read.sort((a, b) => a - b);
  p.updatedAt = Date.now();
  return state;
}

export function markUnread(state, bookId, editionId, n) {
  const p = ensureProgress(state, bookId, editionId);
  p.read = p.read.filter((x) => x !== n);
  p.updatedAt = Date.now();
  return state;
}

export function recordPosition(state, bookId, editionId, chapter, ratio) {
  const p = ensureProgress(state, bookId, editionId);
  const r = Math.min(1, Math.max(0, Number(ratio) || 0));
  p.positions[chapter] = Math.round(r * 1000) / 1000;
  p.updatedAt = Date.now();
  state.last = { bookId, editionId, chapter };
  return state;
}

export function getPosition(state, bookId, editionId, chapter) {
  const p = getProgress(state, bookId, editionId);
  const v = p.positions[chapter];
  return Number.isFinite(v) ? v : 0;
}

export function getLastLocation(state) {
  return state.last || null;
}

// ---------- 书签 ----------

export function listBookmarks(state, bookId, editionId) {
  const list = Array.isArray(state.bookmarks) ? state.bookmarks : [];
  return list
    .filter((b) => b.bookId === bookId && (!editionId || b.editionId === editionId))
    .slice()
    .sort((a, b) => (a.chapter - b.chapter) || (a.paragraph - b.paragraph) || (b.createdAt - a.createdAt));
}

export function addBookmark(state, data) {
  const src = data && typeof data === 'object' ? data : {};
  const createdAt = Number.isFinite(Number(src.createdAt)) ? Number(src.createdAt) : Date.now();
  const b = normalizeBookmark({
    bookId: src.bookId,
    editionId: src.editionId,
    chapter: src.chapter,
    paragraph: src.paragraph,
    text: src.text,
    createdAt,
  });
  if (!b) return null;
  if (!Array.isArray(state.bookmarks)) state.bookmarks = [];
  const key = bookmarkKey(b);
  const existing = state.bookmarks.find((x) => bookmarkKey(x) === key);
  if (existing) {
    if (b.text) existing.text = b.text;
    existing.createdAt = Math.max(existing.createdAt, b.createdAt);
    return existing;
  }
  state.bookmarks.push(b);
  state.bookmarks.sort(compareBookmarksNewestFirst);
  return b;
}

export function removeBookmark(state, key) {
  if (!Array.isArray(state.bookmarks)) return false;
  const before = state.bookmarks.length;
  state.bookmarks = state.bookmarks.filter((b) => bookmarkKey(b) !== key);
  return state.bookmarks.length !== before;
}

// ---------- 笔记 / 划线（annotations） ----------

export function newAnnotationId() {
  return 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export function listAnnotations(state, bookId, editionId) {
  const list = Array.isArray(state && state.annotations) ? state.annotations : [];
  return list
    .filter((a) => (!bookId || a.bookId === bookId) && (!editionId || a.editionId === editionId))
    .slice()
    .sort((a, b) => (a.chapter - b.chapter) || (a.paragraph - b.paragraph) || (a.start - b.start) || (a.createdAt - b.createdAt));
}

export function findAnnotation(state, id) {
  const list = Array.isArray(state && state.annotations) ? state.annotations : [];
  return list.find((a) => a.id === id) || null;
}

export function addAnnotation(state, data) {
  const src = data && typeof data === 'object' ? data : {};
  const now = Number.isFinite(Number(src.createdAt)) ? Number(src.createdAt) : Date.now();
  const a = normalizeAnnotation({
    id: src.id || newAnnotationId(),
    bookId: src.bookId,
    editionId: src.editionId,
    chapter: src.chapter,
    paragraph: src.paragraph,
    start: src.start,
    end: src.end,
    exact: src.exact,
    note: src.note,
    color: src.color,
    groupId: src.groupId,
    createdAt: now,
    updatedAt: now,
  });
  if (!a) return null;
  if (!Array.isArray(state.annotations)) state.annotations = [];
  if (state.annotations.some((x) => x.id === a.id)) return null;
  state.annotations.push(a);
  return a;
}

export function setAnnotationNote(state, id, note) {
  const a = findAnnotation(state, id);
  if (!a) return null;
  a.note = typeof note === 'string' ? note.trim().slice(0, 4000) : '';
  a.updatedAt = Date.now();
  return a;
}

export function setAnnotationColor(state, id, color) {
  const a = findAnnotation(state, id);
  if (!a) return null;
  a.color = normalizeHighlightColor(color);
  a.updatedAt = Date.now();
  return a;
}

export function removeAnnotation(state, id) {
  if (!Array.isArray(state.annotations)) return false;
  const before = state.annotations.length;
  state.annotations = state.annotations.filter((a) => a.id !== id);
  return state.annotations.length !== before;
}

// 同一条跨段划线拆出的多条记录（按段落顺序）；单段 / 旧记录返回自身。
export function annotationsInGroup(state, annotation) {
  if (!annotation) return [];
  if (!annotation.groupId) return [annotation];
  const list = Array.isArray(state && state.annotations) ? state.annotations : [];
  return list
    .filter((a) => a && a.groupId === annotation.groupId && a.bookId === annotation.bookId && a.editionId === annotation.editionId && a.chapter === annotation.chapter)
    .slice()
    .sort((a, b) => (a.paragraph - b.paragraph) || (a.start - b.start) || (a.createdAt - b.createdAt));
}

// 删除一条划线；属于跨段分组的整组删除，返回删除的记录条数。
export function removeAnnotationGroup(state, id) {
  if (!Array.isArray(state.annotations)) return 0;
  const a = findAnnotation(state, id);
  if (!a) return 0;
  const before = state.annotations.length;
  if (!a.groupId) {
    state.annotations = state.annotations.filter((x) => x.id !== a.id);
  } else {
    state.annotations = state.annotations.filter((x) => !(x.groupId === a.groupId && x.bookId === a.bookId && x.editionId === a.editionId && x.chapter === a.chapter));
  }
  return before - state.annotations.length;
}

// ---------- 备份与恢复（导出 / 导入进度、书签、笔记与划线；兼容 v1 备份） ----------

export function buildBackup(state, now) {
  const src = normalizeState(state);
  const ts = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: new Date(ts).toISOString(),
    progress: src.progress,
    last: src.last,
    bookmarks: src.bookmarks,
    annotations: src.annotations,
  };
}

export function parseBackup(input) {
  let data = input;
  if (typeof input === 'string') {
    try {
      data = JSON.parse(input);
    } catch {
      throw new Error('备份文本不是有效的 JSON');
    }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data) || data.format !== BACKUP_FORMAT) {
    throw new Error('不是 books-zh 的备份文件');
  }
  const version = Number(data.version);
  if (!Number.isInteger(version) || version < 1 || version > BACKUP_VERSION) {
    throw new Error('备份文件版本不支持');
  }
  // v1 备份没有 annotations；normalizeState 会安全降级为空数组。
  const norm = normalizeState({ progress: data.progress, last: data.last, bookmarks: data.bookmarks, annotations: data.annotations });
  return {
    format: BACKUP_FORMAT,
    version,
    exportedAt: typeof data.exportedAt === 'string' ? data.exportedAt : '',
    progress: norm.progress,
    last: norm.last,
    bookmarks: norm.bookmarks,
    annotations: norm.annotations,
  };
}

// 把备份合并进当前状态：已读取并集，阅读位置以较新的一份为准，书签按位置去重，
// 笔记/划线按 id 合并（同 id 取 updatedAt 较新者）；当前设备的外观设置、离线缓存标记
// 与已有「继续阅读」位置保持不变。
export function applyBackup(state, input) {
  const backup = parseBackup(input);
  let addedRead = 0;
  let addedBookmarks = 0;
  let addedAnnotations = 0;

  if (!state.progress || typeof state.progress !== 'object') state.progress = {};
  for (const [key, incRaw] of Object.entries(backup.progress)) {
    const inc = normalizeProgressEntry(incRaw);
    const curRaw = state.progress[key];
    if (!curRaw) {
      state.progress[key] = inc;
      addedRead += inc.read.length;
      continue;
    }
    const cur = normalizeProgressEntry(curRaw);
    const mergedRead = Array.from(new Set(cur.read.concat(inc.read))).sort((a, b) => a - b);
    addedRead += mergedRead.length - cur.read.length;
    const positions = { ...cur.positions };
    if (inc.updatedAt > cur.updatedAt) {
      Object.assign(positions, inc.positions);
    } else {
      for (const [ch, ratio] of Object.entries(inc.positions)) {
        if (!(ch in positions)) positions[ch] = ratio;
      }
    }
    state.progress[key] = {
      read: mergedRead,
      positions,
      updatedAt: Math.max(cur.updatedAt, inc.updatedAt),
    };
  }

  if (!state.last && backup.last) state.last = { ...backup.last };

  if (!Array.isArray(state.bookmarks)) state.bookmarks = [];
  const seen = new Set(state.bookmarks.map(bookmarkKey));
  for (const b of backup.bookmarks) {
    const key = bookmarkKey(b);
    if (seen.has(key)) continue;
    seen.add(key);
    state.bookmarks.push({ ...b });
    addedBookmarks += 1;
  }
  state.bookmarks.sort(compareBookmarksNewestFirst);

  if (!Array.isArray(state.annotations)) state.annotations = [];
  const annotationsById = new Map(state.annotations.map((a) => [a.id, a]));
  for (const inc of backup.annotations) {
    const cur = annotationsById.get(inc.id);
    if (!cur) {
      state.annotations.push({ ...inc });
      annotationsById.set(inc.id, inc);
      addedAnnotations += 1;
    } else if (inc.updatedAt > cur.updatedAt) {
      Object.assign(cur, { ...inc });
    }
  }

  return {
    addedRead,
    addedBookmarks,
    totalBookmarks: state.bookmarks.length,
    addedAnnotations,
    totalAnnotations: state.annotations.length,
  };
}
