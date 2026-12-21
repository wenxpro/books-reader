<template>
  <div v-if="book && edition" class="view view--book">
    <header class="topbar">
      <a class="icon-btn" :href="shelfHash()" aria-label="返回书架"><AppIcon name="back" /></a>
      <span class="topbar-title">{{ book.title }}</span>
      <span class="icon-btn icon-btn--ghost" aria-hidden="true"></span>
    </header>
    <main id="main" class="book-page shell" tabindex="-1">
      <section class="book-hero">
        <p class="eyebrow">{{ eyebrowText }}</p>
        <h1 class="book-hero-title">{{ book.title }}</h1>
        <p v-if="book.author" class="book-hero-author">{{ book.author }}</p>
        <p v-if="book.blurb" class="book-hero-blurb">{{ book.blurb }}</p>
      </section>

      <div class="edition-switch" role="tablist" aria-label="选择版本">
        <a v-for="e in book.editions" :key="e.id" class="edition-tab" :class="{ 'is-active': e.id === edition.id }"
           role="tab" :aria-selected="e.id === edition.id ? 'true' : 'false'" :href="bookHash(book.id, e.id)">
          {{ e.name }}<span v-if="e.recommended" class="badge">推荐</span>
        </a>
      </div>
      <p class="edition-note">{{ edition.note }}</p>

      <a class="primary-cta" :href="readHash(book.id, edition.id, target.chapter.n)">
        <span>{{ target.label }}</span><AppIcon name="chevron" />
      </a>

      <div class="book-stats">
        <div><span class="stat-num">{{ rc }} / {{ edition.chapterCount }}</span><span class="stat-label">已读</span></div>
        <div><span class="stat-num">{{ totalCharsText }}</span><span class="stat-label">字数</span></div>
        <div><span class="stat-num">{{ pct }}%</span><span class="stat-label">进度</span></div>
      </div>
      <div class="progress-line" aria-hidden="true"><i :style="{ width: pct + '%' }"></i></div>

      <template v-if="!capNative">
        <div v-if="canOffline" class="offline-box">
          <div class="offline-copy">
            <strong>离线阅读</strong>
            <p>{{ cached ? '整本已缓存，断网也能读。' : ('把整本 ' + edition.chapterCount + ' ' + unit + '存到手机里，没网也能读。') }}</p>
          </div>
          <button type="button" class="ghost-btn" :class="{ 'is-done': cached }" data-action="cache-book"
                  :data-book="book.id" :data-edition="edition.id" :disabled="cacheDisabled" @click="cacheEdition">
            {{ cacheLabel }}
          </button>
        </div>
        <p v-else class="offline-hint">离线缓存 &amp; 安装到主屏幕需要 HTTPS（或 localhost）访问。当前是普通 HTTP 访问，仍可在线阅读。</p>
      </template>

      <section class="toc" aria-labelledby="toc-heading">
        <div class="section-head"><h2 id="toc-heading">目录</h2><span class="section-count">{{ edition.fullName }}</span></div>
        <div class="toc-groups">
          <TocGroups :book="book" :edition="edition" :current-n="currentN" />
        </div>
      </section>

      <p v-if="bookLinks.length" class="book-links">
        <template v-for="(l, i) in bookLinks" :key="i"><span v-if="i > 0"> · </span><a :href="l.href">{{ l.label }}</a></template>
      </p>
    </main>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { app, findBook, findEdition, lastEditionForBook, continueTarget, bookUnit } from '../core/app-state.js';
import { route } from '../core/navigation.js';
import { cacheStates, cacheBookEdition } from '../core/cache.js';
import { getProgress, readCount, getLastLocation, progressKey } from '../../lib/state.js';
import { shelfHash, bookHash, readHash } from '../../lib/router.js';
import { BOOK_TYPE_LABELS } from '../core/config.js';
import AppIcon from '../components/AppIcon.vue';
import TocGroups from '../components/TocGroups.vue';

const capNative = !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform());
const canOffline = typeof caches !== 'undefined' && window.isSecureContext && !capNative;

const book = computed(function () { return findBook(route.value && route.value.bookId); });
const edition = computed(function () {
  const b = book.value;
  if (!b) return null;
  const eid = route.value && route.value.editionId;
  return (eid && findEdition(b, eid)) || lastEditionForBook(b);
});

const unit = computed(function () { return bookUnit(book.value); });
const rc = computed(function () {
  return book.value && edition.value ? readCount(app.state, book.value.id, edition.value.id) : 0;
});
const pct = computed(function () {
  if (!book.value || !edition.value) return 0;
  return edition.value.chapterCount ? Math.round((rc.value / edition.value.chapterCount) * 100) : 0;
});
const target = computed(function () {
  return continueTarget(book.value, edition.value);
});
const currentN = computed(function () {
  if (!book.value || !edition.value) return null;
  const last = getLastLocation(app.state);
  return last && last.bookId === book.value.id && last.editionId === edition.value.id ? last.chapter : null;
});
const totalCharsText = computed(function () {
  return edition.value ? (edition.value.totalChars / 10000).toFixed(1) + ' 万' : '';
});
const eyebrowText = computed(function () {
  if (!book.value || !edition.value) return '';
  const parts = [];
  if (book.value.era) parts.push(book.value.era);
  if (BOOK_TYPE_LABELS[book.value.type]) parts.push(BOOK_TYPE_LABELS[book.value.type]);
  parts.push(edition.value.chapterCount + ' ' + unit.value);
  return parts.join(' · ');
});
const bookLinks = computed(function () {
  const links = book.value && Array.isArray(book.value.links) ? book.value.links : [];
  return links.filter(function (l) { return l && l.label && l.href; });
});

const cacheKey = computed(function () {
  return book.value && edition.value ? progressKey(book.value.id, edition.value.id) : '';
});
const cached = computed(function () {
  return !!(cacheKey.value && app.state.offline && app.state.offline[cacheKey.value]);
});
const cacheState = computed(function () {
  return cacheStates[cacheKey.value] || null;
});
const cacheDisabled = computed(function () {
  return cached.value || !!(cacheState.value && cacheState.value.busy);
});
const cacheLabel = computed(function () {
  if (cached.value) return '已缓存整本 ✓';
  const st = cacheState.value;
  if (st && st.busy) return st.done > 0 ? ('缓存中 ' + st.done + ' / ' + edition.value.chapterCount) : '正在缓存…';
  if (st && st.failed) return '缓存失败，点此重试';
  return '缓存整本';
});

function cacheEdition() {
  cacheBookEdition(book.value, edition.value);
}
</script>
