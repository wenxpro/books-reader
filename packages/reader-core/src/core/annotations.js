// 笔记与划线：选区保存、整组换色 / 笔记 / 删除 / 撤销，以及列表和面板的打开入口
import { reactive, watch } from 'vue';
import { app, persist, findBook, findEdition, bookUnit } from './app-state.js';
import { showToast, sheet, openSheet, closeSheet } from './ui.js';
import { reader, scrollAnchor, afterChapterBodyChange } from './reader.js';
import {
  lastHighlightColor, rememberHighlightColor, highlightColorNames,
} from './highlight-colors.js';
import {
  listAnnotations, findAnnotation, addAnnotation, setAnnotationNote, setAnnotationColor,
  removeAnnotationGroup, annotationsInGroup, HIGHLIGHT_COLORS, normalizeHighlightColor,
} from '../../lib/state.js';
import { groupAnnotationsForList } from '../../lib/annotation-list.js';

export { HIGHLIGHT_COLORS, listAnnotations, findAnnotation };

export function annotationEditionOrder() {
  const order = {};
  let idx = 0;
  (app.manifest && app.manifest.books ? app.manifest.books : []).forEach(function (b) {
    (b.editions || []).forEach(function (e) {
      order[b.id + '\u0000' + e.id] = idx++;
    });
  });
  return order;
}

// 当前书（或全部书籍）的跨段合并组；order 按书架 / 版本顺序
export function annotationGroups(scope, bookId) {
  const all = scope === 'all';
  const id = bookId || (reader.ctx ? reader.ctx.bookId : (app.state.last && app.state.last.bookId));
  if (!all && !id) return [];
  const list = all ? listAnnotations(app.state) : listAnnotations(app.state, id);
  return groupAnnotationsForList(list, { order: annotationEditionOrder() });
}

export function currentBookAnnotationGroups() {
  const id = reader.ctx ? reader.ctx.bookId : (app.state.last && app.state.last.bookId);
  if (!id) return [];
  return annotationGroups('book', id);
}

export function openAnnotationsSheet(scope) {
  if (scope === 'all') {
    openSheet('annotations', { scope: 'all' });
    return;
  }
  if (!reader.ctx) return;
  openSheet('annotations', { scope: 'book', bookId: reader.ctx.bookId });
}

export function selectionSegments(sel) {
  if (!sel) return [];
  const valid = function (s) {
    return !!(s && Number.isInteger(s.paragraph) && s.paragraph >= 0 && Number.isInteger(s.start) && Number.isInteger(s.end)
      && s.start >= 0 && s.end > s.start && typeof s.exact === 'string');
  };
  if (Array.isArray(sel.segments) && sel.segments.length) {
    return sel.segments.filter(valid).map(function (s) {
      return { paragraph: s.paragraph, start: s.start, end: s.end, exact: s.exact };
    });
  }
  return valid(sel) ? [{ paragraph: sel.paragraph, start: sel.start, end: sel.end, exact: sel.exact }] : [];
}

export function groupAnnotationsFor(a) {
  if (!a) return [];
  const list = annotationsInGroup(app.state, a);
  return list && list.length ? list : [a];
}

function findAnnotationForSegment(seg) {
  if (!reader.ctx || !seg) return null;
  const ctx = reader.ctx;
  return listAnnotations(app.state, ctx.bookId, ctx.editionId).find(function (a) {
    return a.chapter === ctx.n && a.paragraph === seg.paragraph && a.start === seg.start && a.end === seg.end;
  }) || null;
}

// 当前选区若与已有划线完全一致（单段单条，或跨段整组）则返回代表记录。
export function findAnnotationAtSelection(sel) {
  if (!reader.ctx) return null;
  const segs = selectionSegments(sel);
  if (!segs.length) return null;
  const matches = segs.map(findAnnotationForSegment);
  if (matches.some(function (a) { return !a; })) return null;
  if (segs.length === 1) return matches[0];
  const gid = matches[0].groupId || '';
  if (!gid) return null;
  return matches.every(function (a) { return a.groupId === gid; }) ? matches[0] : null;
}

function newAnnotationGroupId() {
  return 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function sameChapter(a) {
  return !!(reader.ctx && reader.ctx.bookId === a.bookId && reader.ctx.editionId === a.editionId && reader.ctx.n === a.chapter);
}

// 新划线保存后的「撤销」：单段删这一条，跨段删整组；不关任何面板。
export function undoNewAnnotation(id) {
  const a = findAnnotation(app.state, id);
  if (!a) return;
  const same = sameChapter(a);
  const anchor = same ? scrollAnchor() : null;
  if (!removeAnnotationGroup(app.state, id)) return;
  persist();
  if (same) afterChapterBodyChange(anchor);
  showToast('已撤销划线');
}

// 保存划线（单段或跨段）：单段一条记录；跨段按段落拆成多条，用 groupId 关联。
// 同一组共用同一 color；旧记录 / 缺省为 amber。
export function addHighlightFromSelection(sel, note, color) {
  if (!reader.ctx || !sel) return null;
  const segs = selectionSegments(sel);
  if (!segs.length) return null;
  const ctx = reader.ctx;
  const anchor = scrollAnchor();
  const noteValue = note || '';
  const colorValue = rememberHighlightColor(color || lastHighlightColor.value);
  let saved = null;
  if (segs.length === 1) {
    const seg = segs[0];
    const existing = findAnnotationForSegment(seg);
    if (existing) {
      // 已有划线只更新笔记，保留原颜色
      saved = setAnnotationNote(app.state, existing.id, noteValue || existing.note || '');
    } else {
      saved = addAnnotation(app.state, {
        bookId: ctx.bookId,
        editionId: ctx.editionId,
        chapter: ctx.n,
        paragraph: seg.paragraph,
        start: seg.start,
        end: seg.end,
        exact: seg.exact,
        note: noteValue,
        color: colorValue,
      });
    }
  } else {
    const duplicate = findAnnotationAtSelection(sel);
    if (duplicate) {
      groupAnnotationsFor(duplicate).forEach(function (a) {
        const updated = setAnnotationNote(app.state, a.id, noteValue || a.note || '');
        if (updated) saved = updated;
      });
    } else {
      const groupId = newAnnotationGroupId();
      // 新笔记留空时，若选区里已有带笔记的旧记录，沿用那条笔记，保证整组一致
      let groupNote = noteValue;
      if (!groupNote) {
        for (let i = 0; i < segs.length; i++) {
          const hit = findAnnotationForSegment(segs[i]);
          if (hit && hit.note) { groupNote = hit.note; break; }
        }
      }
      segs.forEach(function (seg) {
        let a = findAnnotationForSegment(seg);
        if (a) {
          a.groupId = groupId;
          a.color = colorValue;
          if (groupNote) a.note = groupNote;
          a.updatedAt = Date.now();
        } else {
          a = addAnnotation(app.state, {
            bookId: ctx.bookId,
            editionId: ctx.editionId,
            chapter: ctx.n,
            paragraph: seg.paragraph,
            start: seg.start,
            end: seg.end,
            exact: seg.exact,
            note: groupNote,
            color: colorValue,
            groupId: groupId,
          });
        }
        if (a && !saved) saved = a;
      });
    }
  }
  if (!saved) return null;
  persist();
  afterChapterBodyChange(anchor);
  return saved;
}

// 保存选区为划线（原生系统菜单「划线」与底部工具条色点共用）：
// 原生菜单用上次用过的颜色（默认 amber）；底部工具条点哪个色点就用哪个颜色。
// 重复区间提示可查看，新划线 toast 可撤销。
export function triggerHighlightSelection(sel, color, clearSelection) {
  if (!reader.ctx || !sel) return;
  const existing = findAnnotationAtSelection(sel);
  if (existing) {
    if (clearSelection) clearSelection();
    showToast('这段文字已经划线 · 点此查看', function () {
      openHighlightActionsSheet(existing.id);
    }, 5000);
    return;
  }
  const a = addHighlightFromSelection(sel, '', color || lastHighlightColor.value);
  if (clearSelection) clearSelection();
  if (a) showToast('已划线 · 点此撤销', function () { undoNewAnnotation(a.id); }, 5000);
}

// 换色：整组同步，记住为下次默认色；操作面板保持打开并更新选中态 / 引用色条（响应式自动更新）
export function recolorAnnotation(annotationId, color) {
  const existing = findAnnotation(app.state, annotationId);
  if (!existing) return;
  const value = normalizeHighlightColor(color);
  if (normalizeHighlightColor(existing.color) === value) return;
  const group = groupAnnotationsFor(existing);
  const same = sameChapter(existing);
  const anchor = same ? scrollAnchor() : null;
  group.forEach(function (a) { setAnnotationColor(app.state, a.id, value); });
  persist();
  rememberHighlightColor(value);
  if (same) afterChapterBodyChange(anchor);
}

// ---------- 划线操作面板 / 写笔记面板 ----------

export function openHighlightActionsSheet(annotationId) {
  const existing = findAnnotation(app.state, annotationId);
  if (!existing) { showToast('没有找到这条划线'); return; }
  openSheet('hl-actions', { annotationId: annotationId });
}

export const noteEditor = reactive({
  active: false,
  selection: null,
  annotationId: null,
  color: 'amber',
});

export function annotationLocation(existing) {
  const b = findBook(existing.bookId);
  const e = b ? findEdition(b, existing.editionId) : null;
  const c = e ? e.chapters.find(function (x) { return x.n === existing.chapter; }) : null;
  return (b ? b.title : existing.bookId) + ' · ' +
    (c ? c.label + '　' + c.name : ('第 ' + existing.chapter + ' ' + (b ? bookUnit(b) : '章')));
}

export function openNoteSheet(selection, annotationId) {
  let quote = '';
  let note = '';
  let locationLabel = '';
  let existing = null;
  let quoteColor = lastHighlightColor.value;
  if (annotationId) {
    existing = findAnnotation(app.state, annotationId);
    if (!existing) { showToast('没有找到这条划线'); return; }
    const group = groupAnnotationsFor(existing);
    quote = group.map(function (a) { return a.exact; }).join('\n');
    note = existing.note || (group.find(function (a) { return a.note; }) || {}).note || '';
    quoteColor = normalizeHighlightColor(existing.color);
    locationLabel = annotationLocation(existing);
  } else if (selection) {
    if (!reader.ctx) return;
    const b = findBook(reader.ctx.bookId);
    const e = b ? findEdition(b, reader.ctx.editionId) : null;
    const c = e ? e.chapters.find(function (x) { return x.n === reader.ctx.n; }) : null;
    quote = selection.exact;
    locationLabel = (b ? b.title : '') + ' · ' + (c ? c.label + '　' + c.name : '');
  } else {
    return;
  }
  noteEditor.active = true;
  noteEditor.selection = selection || null;
  noteEditor.annotationId = annotationId || null;
  noteEditor.color = normalizeHighlightColor(quoteColor);
  openSheet('note', {
    quote: quote,
    note: note,
    locationLabel: locationLabel,
    isExisting: !!existing,
  });
}

export function pickNoteColor(color) {
  const value = normalizeHighlightColor(color);
  if (noteEditor.annotationId) recolorAnnotation(noteEditor.annotationId, value);
  noteEditor.color = value;
}

export function saveNoteFromSheet(noteText) {
  if (!noteEditor.active) return;
  const editor = {
    selection: noteEditor.selection,
    annotationId: noteEditor.annotationId,
    color: noteEditor.color,
  };
  const note = typeof noteText === 'string' ? noteText : '';
  let saved = null;
  let createdNew = false;
  if (editor.annotationId) {
    const existing = findAnnotation(app.state, editor.annotationId);
    if (!existing) { showToast('没有找到这条划线'); closeSheet(); return; }
    // 跨段划线：笔记同步到整组记录
    groupAnnotationsFor(existing).forEach(function (a) {
      const updated = setAnnotationNote(app.state, a.id, note);
      if (a.id === existing.id && updated) saved = updated;
    });
    if (!saved) saved = existing;
    persist();
    const same = sameChapter(existing);
    const anchor = same ? scrollAnchor() : null;
    if (same) afterChapterBodyChange(anchor);
  } else if (editor.selection) {
    createdNew = !findAnnotationAtSelection(editor.selection);
    saved = addHighlightFromSelection(editor.selection, note, normalizeHighlightColor(editor.color || lastHighlightColor.value));
  }
  if (!saved) { showToast('保存失败，请重新选择文字'); return; }
  noteEditor.active = false;
  noteEditor.selection = null;
  noteEditor.annotationId = null;
  closeSheet();
  if (createdNew) {
    showToast(saved.note ? '笔记已保存 · 点此撤销' : '已划线 · 点此撤销', function () { undoNewAnnotation(saved.id); }, 5000);
  } else {
    showToast(saved.note ? '笔记已保存' : (editor.annotationId ? '已清除笔记（保留划线）' : '已划线'));
  }
}

// 删除划线后可在 toast 里撤销：恢复整组记录（id / 笔记 / 颜色 / groupId 原样保留）
export function restoreDeletedAnnotations(records) {
  if (!Array.isArray(records) || !records.length) return;
  const first = records[0];
  const same = sameChapter(first);
  const anchor = same ? scrollAnchor() : null;
  let restored = 0;
  records.forEach(function (rec) {
    if (!rec || findAnnotation(app.state, rec.id)) return;
    const a = addAnnotation(app.state, {
      id: rec.id,
      bookId: rec.bookId,
      editionId: rec.editionId,
      chapter: rec.chapter,
      paragraph: rec.paragraph,
      start: rec.start,
      end: rec.end,
      exact: rec.exact,
      note: rec.note,
      color: rec.color,
      groupId: rec.groupId,
      createdAt: rec.createdAt,
    });
    if (a) restored++;
  });
  if (!restored) return;
  persist();
  if (same) afterChapterBodyChange(anchor);
  showToast(restored > 1 ? '已恢复整组划线' : '已恢复划线');
}

export function removeAnnotationAndRefresh(id) {
  const a = findAnnotation(app.state, id);
  if (!a) { closeSheet(); return; }
  const group = groupAnnotationsFor(a).map(function (x) { return Object.assign({}, x); });
  const same = sameChapter(a);
  const anchor = same ? scrollAnchor() : null;
  if (removeAnnotationGroup(app.state, id)) {
    persist();
    if (same) afterChapterBodyChange(anchor);
    showToast(group.length > 1 ? '已删除整组划线 · 点此撤销' : '已删除划线 · 点此撤销', function () {
      restoreDeletedAnnotations(group);
    }, 5000);
  }
  noteEditor.active = false;
  noteEditor.selection = null;
  noteEditor.annotationId = null;
  closeSheet();
}

// 关闭笔记面板后重置编辑状态（下滑 / 点击遮罩 / Escape 也走这里）
watch(function () { return sheet.open; }, function (open) {
  if (!open) {
    noteEditor.active = false;
    noteEditor.selection = null;
    noteEditor.annotationId = null;
  }
});
