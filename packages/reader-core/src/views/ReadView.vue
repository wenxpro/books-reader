<template>
  <div class="view view--read">
    <div v-if="status === 'ready'" class="read-progress" aria-hidden="true"><i id="read-bar-fill" :style="{ width: progressPct }"></i></div>

    <header class="reader-top">
      <a class="icon-btn" :href="backHref" aria-label="返回目录"><AppIcon name="back" /></a>
      <div class="reader-top-title">
        <span>{{ book ? book.title : '' }}</span>
        <small>{{ subtitle }}</small>
      </div>
      <template v-if="status === 'ready'">
        <button type="button" class="icon-btn tts-top-btn" :class="{ 'is-on': ttsActive }" id="tts-top-btn" data-action="tts-toggle"
                :aria-label="ttsTopLabel" :aria-pressed="ttsActive ? 'true' : 'false'" :title="'朗读本' + unit" @click="toggleTts">
          <AppIcon name="headphones" />
        </button>
        <button type="button" class="icon-btn bookmark-btn" data-action="bookmarks" aria-label="书签" title="书签" aria-haspopup="dialog" @click="openBookmarksSheet">
          <AppIcon name="bookmark" />
        </button>
        <button type="button" class="icon-btn text-btn" data-action="settings" aria-label="阅读设置" aria-haspopup="dialog" @click="openSettingsSheet">Aa</button>
      </template>
      <template v-else-if="status === 'error'">
        <span class="icon-btn icon-btn--ghost" aria-hidden="true"></span>
      </template>
      <template v-else>
        <button type="button" class="icon-btn text-btn" data-action="settings" aria-label="阅读设置" aria-haspopup="dialog" @click="openSettingsSheet">Aa</button>
      </template>
    </header>

    <main id="main" class="reader-main shell" tabindex="-1">
      <div v-if="status === 'loading'" class="reading-state">
        <p>正在翻开 {{ chapter ? chapter.label : '' }}…</p>
      </div>

      <div v-else-if="status === 'error'" class="error-page">
        <div class="error-seal" aria-hidden="true">!</div>
        <h1>这一{{ unit }}没打开</h1>
        <p>没有读到正文，可能是网络或服务暂时断了。</p>
        <p class="error-detail">{{ errorText }}</p>
        <p class="error-actions">
          <button type="button" class="primary-cta" data-action="retry" @click="reload">再试一次</button>
          <a class="ghost-btn" :href="backHref">返回目录</a>
        </p>
      </div>

      <article v-else-if="status === 'ready' && book && edition && chapter" class="chapter" :data-n="chapter.n">
        <div class="chapter-head">
          <h1 class="chapter-title">
            <span class="chapter-label">{{ chapter.label }}</span>
            <span class="chapter-name">{{ chapter.name }}</span>
          </h1>
          <p class="chapter-meta">{{ book.title }} · {{ edition.name }} · 第 {{ chapter.n }} / {{ edition.chapterCount }} {{ unit }}</p>
        </div>

        <div v-if="hasPlain" class="text-mode" role="group" aria-label="正文版本">
          <button v-for="m in modes" :key="m.value" type="button" class="text-mode-btn" data-action="set-text-mode"
                  :data-value="m.value" :aria-pressed="effectiveMode === m.value ? 'true' : 'false'" @click="setTextMode(m.value)">{{ m.label }}</button>
        </div>
        <p v-else-if="showMissingPlainHint" class="mode-empty">本{{ unit }}白话译文尚未整理，暂显示原文。</p>

        <div class="chapter-body-slot" v-html="chapterBodyHtml" @click="onBodyClick"></div>

        <footer class="chapter-end">
          <span class="chapter-end-mark" aria-hidden="true">· 本{{ unit }}完 ·</span>
          <div class="chapter-end-nav">
            <a v-if="prev" class="ghost-btn" :href="readHash(book.id, edition.id, prev.n)">← 上一{{ unit }}</a>
            <a v-if="next" class="ghost-btn" :href="readHash(book.id, edition.id, next.n)">下一{{ unit }} →</a>
          </div>
          <button type="button" class="read-toggle" data-action="toggle-read" :aria-pressed="isReadNow ? 'true' : 'false'" @click="onToggleRead">
            {{ isReadNow ? '已读 · 点按取消' : ('标记本' + unit + '已读') }}
          </button>
        </footer>
      </article>
    </main>

    <nav v-if="status === 'ready' && book && edition" class="reader-nav" aria-label="章节导航">
      <a v-if="prev" class="rnav" :href="readHash(book.id, edition.id, prev.n)" rel="prev">
        <span class="rnav-arrow" aria-hidden="true">←</span><span>上一{{ unit }}</span>
      </a>
      <span v-else class="rnav is-disabled" aria-disabled="true"><span class="rnav-arrow" aria-hidden="true">←</span><span>上一{{ unit }}</span></span>
      <button type="button" class="rnav rnav--toc" data-action="toc" aria-haspopup="dialog" @click="openTocSheet"><AppIcon name="list" /><span>目录</span></button>
      <a v-if="next" class="rnav" :href="readHash(book.id, edition.id, next.n)" rel="next">
        <span>下一{{ unit }}</span><span class="rnav-arrow" aria-hidden="true">→</span>
      </a>
      <span v-else class="rnav is-disabled" aria-disabled="true"><span>下一{{ unit }}</span><span class="rnav-arrow" aria-hidden="true">→</span></span>
    </nav>

    <div v-if="status === 'ready'" class="tts-bar" id="tts-bar" role="region" aria-label="朗读控制" :hidden="!ttsActive"
         :class="{ 'is-playing': ttsInfo.state === 'playing', 'is-paused': ttsInfo.state === 'paused' }">
      <span class="tts-eq" aria-hidden="true"><i></i><i></i><i></i></span>
      <span class="tts-status" id="tts-status">{{ ttsStatusText }}</span>
      <div class="tts-controls">
        <button type="button" class="tts-btn" data-action="tts-prev" aria-label="上一段" @click="ttsPrevParagraph"><AppIcon name="prev" /></button>
        <button type="button" class="tts-btn tts-btn--main" id="tts-play-btn" data-action="tts-toggle" :aria-label="ttsPlayLabel" @click="toggleTts">
          <AppIcon :name="ttsPlayIcon" />
        </button>
        <button type="button" class="tts-btn" data-action="tts-next" aria-label="下一段" @click="ttsNextParagraph"><AppIcon name="next" /></button>
        <button type="button" class="tts-btn tts-btn--rate" id="tts-rate-btn" data-action="tts-rate-menu" aria-label="朗读语速" aria-haspopup="menu"
                :aria-expanded="rateMenuOpen ? 'true' : 'false'" title="朗读语速" @click="setRateMenu(!rateMenuOpen)">
          <span id="tts-rate-label">{{ rateLabel }}</span><span class="tts-caret" aria-hidden="true">▴</span>
        </button>
        <button type="button" class="tts-btn" data-action="tts-stop" aria-label="停止朗读" @click="stopTts"><AppIcon name="close" /></button>
      </div>
      <div class="tts-rate-menu" id="tts-rate-menu" role="menu" aria-label="朗读语速" :hidden="!rateMenuOpen">
        <button v-for="r in TTS_RATES" :key="r" type="button" class="tts-rate-opt" role="menuitemradio" data-action="set-tts-rate"
                :data-value="r" :aria-checked="Number(app.state.settings.ttsRate) === r ? 'true' : 'false'" @click="selectTtsRate(r)">{{ formatRate(r) }}</button>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, watch, onBeforeUnmount } from 'vue';
import { app, bookUnit } from '../core/app-state.js';
import { readState, effectiveMode, chapterBodyHtml, progressPct, toggleRead } from '../core/reader.js';
import {
  ttsInfo, ttsActive, rateMenuOpen, setRateMenu, selectTtsRate, toggleTts, stopTts,
  ttsPrevParagraph, ttsNextParagraph, formatRate,
} from '../core/tts.js';
import { setTextMode } from '../core/settings-actions.js';
import { openSheet } from '../core/ui.js';
import { openBookmarksSheet } from '../core/bookmarks.js';
import { openHighlightActionsSheet } from '../core/annotations.js';
import { openPublicNoteSheet } from '../core/public-notes.js';
import { openRelationPopover } from '../core/relation-popover.js';
import { isRead, TTS_RATES } from '../../lib/state.js';
import { bookHash, shelfHash, readHash } from '../../lib/router.js';
import AppIcon from '../components/AppIcon.vue';

const modes = [
  { value: 'original', label: '原文' },
  { value: 'plain', label: '白话' },
  { value: 'parallel', label: '对照' },
];

const status = computed(function () { return readState.status; });
const book = computed(function () { return readState.book; });
const edition = computed(function () { return readState.edition; });
const chapter = computed(function () { return readState.chapter; });
const unit = computed(function () { return bookUnit(book.value); });
const backHref = computed(function () {
  return book.value && edition.value ? bookHash(book.value.id, edition.value.id) : shelfHash();
});
const subtitle = computed(function () {
  if (status.value === 'error') return chapter.value ? chapter.value.label : '';
  if (!book.value || !edition.value || !chapter.value) return '';
  return edition.value.name + ' · ' + chapter.value.n + ' / ' + edition.value.chapterCount;
});
const errorText = computed(function () {
  const err = readState.error;
  return err && err.message ? err.message : String(err || '');
});
const hasPlain = computed(function () {
  return !!(readState.plainParagraphs && readState.plainParagraphs.length);
});
const showMissingPlainHint = computed(function () {
  return !hasPlain.value && book.value && book.value.type === 'primary' &&
    app.state.settings.textMode && app.state.settings.textMode !== 'original';
});

const chapterIndex = computed(function () {
  if (!edition.value || !chapter.value) return -1;
  return edition.value.chapters.findIndex(function (c) { return c.n === chapter.value.n; });
});
const prev = computed(function () {
  if (!edition.value || chapterIndex.value <= 0) return null;
  return edition.value.chapters[chapterIndex.value - 1];
});
const next = computed(function () {
  if (!edition.value || chapterIndex.value < 0) return null;
  return edition.value.chapters[chapterIndex.value + 1] || null;
});
const isReadNow = computed(function () {
  if (!readState.bookId || !readState.editionId) return false;
  return isRead(app.state, readState.bookId, readState.editionId, readState.n);
});

const ttsTopLabel = computed(function () {
  if (!ttsActive.value) return '开始朗读';
  return ttsInfo.state === 'playing' ? '暂停朗读' : '继续朗读';
});
const ttsPlayIcon = computed(function () { return ttsInfo.state === 'playing' ? 'pause' : 'play'; });
const ttsPlayLabel = computed(function () { return ttsInfo.state === 'playing' ? '暂停朗读' : '继续朗读'; });
const ttsStatusText = computed(function () {
  if (!ttsActive.value) return '朗读';
  const prefix = ttsInfo.state === 'paused' ? '已暂停' : '朗读';
  return prefix + ' ' + (ttsInfo.paragraphOrdinal + 1) + ' / ' + ttsInfo.paragraphTotal + ' 段';
});
const rateLabel = computed(function () { return formatRate(app.state.settings.ttsRate); });

function onBodyClick(e) {
  const target = e.target && e.target.closest ? e.target : null;
  if (!target) return;
  const hl = target.closest('mark.user-hl');
  if (hl) {
    const id = hl.getAttribute('data-hl') || '';
    if (id) openHighlightActionsSheet(id);
    return;
  }
  const pub = target.closest('mark.public-hl');
  if (pub) {
    openPublicNoteSheet(pub.getAttribute('data-pub') || '');
    return;
  }
  const rel = target.closest('mark.xref, [data-action="open-relations"]');
  if (rel) openRelationPopover(rel);
}

function openSettingsSheet() {
  openSheet('settings', {});
}

function openTocSheet() {
  openSheet('toc', {});
}

function onToggleRead() {
  toggleRead();
}

function reload() {
  location.reload();
}

const stopHasTts = watch([ttsActive, status], function (vals) {
  const active = vals[0];
  const st = vals[1];
  document.body.classList.toggle('has-tts', !!active && st === 'ready');
}, { immediate: true, flush: 'sync' });

onBeforeUnmount(function () {
  stopHasTts();
  document.body.classList.remove('has-tts');
  setRateMenu(false);
});
</script>
