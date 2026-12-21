// 全文搜索索引按需加载（书架搜索面板）
import { app } from './app-state.js';
import { SEARCH_INDEX_URL } from './config.js';

export function ensureSearchIndex() {
  if (app.searchIndex || app.searchLoading) return;
  app.searchLoading = true;
  app.searchError = '';
  fetch(SEARCH_INDEX_URL, { cache: 'no-cache' }).then(function (res) {
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }).then(function (data) {
    if (!data || !Array.isArray(data.books)) throw new Error('索引格式不对');
    app.searchIndex = data;
  }).catch(function (err) {
    app.searchError = (err && err.message) ? err.message : String(err);
  }).then(function () {
    app.searchLoading = false;
  });
}
