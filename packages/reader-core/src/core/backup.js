// 备份与恢复：导出 .json / 复制文本 / 粘贴或文件导入合并
import { app, persist } from './app-state.js';
import { showToast, closeSheet, openSheet } from './ui.js';
import { flushReader } from './reader.js';
import { onRoute } from './navigation.js';
import { buildBackup, applyBackup } from '../../lib/state.js';
import { copyTextToClipboard } from './clipboard.js';

export function openBackupSheet() {
  openSheet('backup', {});
}

export function backupStats() {
  const progress = app.state.progress && typeof app.state.progress === 'object' ? app.state.progress : {};
  let read = 0;
  for (const entry of Object.values(progress)) {
    if (entry && Array.isArray(entry.read)) read += entry.read.length;
  }
  const marks = Array.isArray(app.state.bookmarks) ? app.state.bookmarks.length : 0;
  const annotations = Array.isArray(app.state.annotations) ? app.state.annotations.length : 0;
  return { read: read, marks: marks, annotations: annotations };
}

export function backupJsonText() {
  flushReader();
  return JSON.stringify(buildBackup(app.state), null, 2);
}

export function backupFileName() {
  const d = new Date();
  const pad = function (n) { return String(n).padStart(2, '0'); };
  return 'books-zh-backup-' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + '.json';
}

export function exportBackup() {
  const text = backupJsonText();
  try {
    const blob = new Blob([text], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = backupFileName();
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    showToast('已导出备份文件');
  } catch (err) {
    showToast('导出失败，可改用「复制备份文本」');
  }
}

export function copyBackup() {
  copyTextToClipboard(
    backupJsonText(),
    function () { showToast('已复制备份文本'); },
    function () { showToast('复制失败，请改用导出备份文件'); }
  );
}

export function importBackupText(text) {
  if (!text || !String(text).trim()) {
    showToast('请先选择或粘贴备份内容');
    return;
  }
  try {
    const stats = applyBackup(app.state, String(text));
    persist();
    closeSheet();
    onRoute();
    showToast('已合并 · 新增 ' + stats.addedRead + ' 条已读、' + stats.addedBookmarks + ' 个书签、' + stats.addedAnnotations + ' 条笔记/划线');
  } catch (err) {
    showToast((err && err.message) || '备份文件格式不对');
  }
}

export function importBackupFile(file) {
  if (!file) return;
  if (typeof file.text === 'function') {
    file.text().then(importBackupText).catch(function () { showToast('读取备份文件失败'); });
    return;
  }
  try {
    const reader = new FileReader();
    reader.onload = function () { importBackupText(String(reader.result || '')); };
    reader.onerror = function () { showToast('读取备份文件失败'); };
    reader.readAsText(file);
  } catch (err) {
    showToast('读取备份文件失败');
  }
}
