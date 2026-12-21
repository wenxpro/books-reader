// 书页「缓存整本」：把某版本的原文 / 白话章节写入 Cache Storage
import { reactive } from 'vue';
import { CHAPTER_CACHE } from './config.js';
import { app, persist, chapterUrl, bookUnit } from './app-state.js';
import { showToast } from './ui.js';
import { progressKey } from '../../lib/state.js';

export const cacheStates = reactive({});

export async function cacheBookEdition(book, edition) {
  if (!book || !edition) return;
  if (typeof caches === 'undefined' || !window.isSecureContext) {
    showToast('离线缓存需要 HTTPS 或 localhost 访问');
    return;
  }
  const key = progressKey(book.id, edition.id);
  if (!cacheStates[key]) cacheStates[key] = { busy: false, done: 0, failed: false };
  const st = cacheStates[key];
  if (st.busy) return;
  st.busy = true;
  st.failed = false;
  st.done = 0;
  try {
    const cache = await caches.open(CHAPTER_CACHE);
    let done = 0;
    for (const ch of edition.chapters) {
      const urls = [chapterUrl(ch)];
      if (ch.plainFile) urls.push(new URL(ch.plainFile, document.baseURI).href);
      for (const url of urls) {
        const hit = await cache.match(url);
        if (!hit) await cache.add(url);
      }
      done += 1;
      st.done = done;
    }
    app.state.offline = app.state.offline || {};
    app.state.offline[key] = Date.now();
    persist();
    st.busy = false;
    showToast('已缓存 ' + edition.chapters.length + ' ' + bookUnit(book) + '，可离线阅读');
  } catch (err) {
    console.warn('离线缓存失败', err);
    st.busy = false;
    st.failed = true;
    showToast('离线缓存失败，请检查网络后重试');
  }
}
