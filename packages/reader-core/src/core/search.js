// 全文搜索索引按需加载（书架搜索面板）
import { app } from './app-state.js';
import { SEARCH_INDEX_URL } from './config.js';
import { fetchJsonGz } from '../../lib/fetch-gz.js';

export function ensureSearchIndex() {
  if (app.searchIndex || app.searchLoading) return;
  app.searchLoading = true;
  app.searchError = '';
  fetchJsonGz(SEARCH_INDEX_URL).then(function (data) {
    if (!data || !Array.isArray(data.books)) throw new Error('索引格式不对');
    app.searchIndex = data;
  }).catch(function (err) {
    app.searchError = (err && err.message) ? err.message : String(err);
  }).then(function () {
    app.searchLoading = false;
  });
}
