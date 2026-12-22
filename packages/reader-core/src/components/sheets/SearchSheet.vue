<template>
  <SheetShell kind="search" title="搜索" close-label="关闭搜索" body-class="search-body">
    <template #before-body>
      <div class="search-box">
        <IonSearchbar ref="searchRef" id="search-input" class="search-input" :debounce="0" v-model="query"
                      placeholder="搜索全书正文（空格分隔多个词）" enterkeyhint="search" aria-label="搜索全书"
                      show-cancel-button="never" show-clear-button="always"></IonSearchbar>
      </div>
    </template>
    <div id="search-status" class="search-status" role="status" aria-live="polite" v-html="statusHtml"></div>
    <ol id="search-results" class="search-results">
      <li v-for="(r, i) in results" :key="i" class="search-item">
        <a class="search-link" :href="readHash(r.bookId, r.editionId, r.chapter, r.paragraph)">
          <span class="search-meta">{{ resultMeta(r) }}</span>
          <span class="search-snippet" v-html="snippetHtml(r)"></span>
        </a>
      </li>
    </ol>
  </SheetShell>
</template>

<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { IonSearchbar } from '../../ionic.js';
import { app } from '../../core/app-state.js';
import { sheet } from '../../core/ui.js';
import { ensureSearchIndex } from '../../core/search.js';
import { searchContent, highlightSegments, parseSearchTerms } from '../../../lib/search.js';
import { escHtml } from '../../../lib/chapter-render.js';
import { readHash } from '../../../lib/router.js';
import SheetShell from '../SheetShell.vue';

const searchRef = ref(null);
const query = ref('');
const appliedQuery = ref('');
let debounceTimer = 0;

watch(query, function (val) {
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(function () {
    debounceTimer = 0;
    appliedQuery.value = String(val || '');
  }, 120);
});

const terms = computed(function () { return parseSearchTerms(appliedQuery.value); });
const results = computed(function () {
  if (!terms.value.length || app.searchError || !app.searchIndex) return [];
  return searchContent(app.searchIndex, appliedQuery.value, { limit: 80, perChapter: 5 });
});

const statusHtml = computed(function () {
  const q = appliedQuery.value.trim();
  const ts = terms.value;
  if (!ts.length) {
    const text = app.searchError ? '搜索索引不可用' : (app.searchIndex ? '输入关键词开始搜索' : '正在加载搜索索引…');
    return escHtml(text);
  }
  if (app.searchError) {
    return '搜索索引不可用：' + escHtml(app.searchError) + '<br>请先在内容目录运行 build-data 生成 <code>data/search-index.json</code>。';
  }
  if (!app.searchIndex) return '正在加载搜索索引…';
  if (!results.value.length) return escHtml('没有找到包含「' + q + '」的段落');
  const n = results.value.length;
  return escHtml('找到 ' + n + ' 条结果' + (n >= 80 ? '（仅显示前 80 条，请缩小关键词）' : ''));
});

function resultMeta(r) {
  return r.bookTitle + ' · ' + r.editionName + ' · ' + r.chapterLabel +
    (r.chapterName ? '　' + r.chapterName : '') + ' · 第 ' + (r.paragraph + 1) + ' 段';
}

function snippetHtml(r) {
  return highlightSegments(r.snippet, terms.value).map(function (seg) {
    return seg.hit ? '<mark class="search-hit">' + escHtml(seg.text) + '</mark>' : escHtml(seg.text);
  }).join('');
}

function searchbarElement() {
  const cmp = searchRef.value;
  return cmp && (cmp.$el || cmp);
}

function configureSearchbar() {
  const el = searchbarElement();
  if (!el) return;
  // 自定义元素属性在首帧可能以 attribute 写入，这里显式用属性关闭取消按钮
  try {
    el.showCancelButton = 'never';
    el.showClearButton = 'always';
  } catch (err) { /* ignore */ }
}

function focusSearchbar() {
  const el = searchbarElement();
  if (!el) return;
  configureSearchbar();
  try {
    if (typeof el.setFocus === 'function') {
      el.setFocus();
      return;
    }
  } catch (err) { /* ignore */ }
  const native = el.querySelector ? el.querySelector('input') : null;
  if (native && typeof native.focus === 'function') {
    native.focus();
    return;
  }
  try {
    const inner = el.shadowRoot && el.shadowRoot.querySelector('input');
    if (inner) inner.focus();
  } catch (err) { /* ignore */ }
}

onMounted(function () {
  query.value = '';
  appliedQuery.value = '';
  ensureSearchIndex();
  nextTick(function () {
    configureSearchbar();
    // 在点击事件里同步聚焦，iOS WKWebView 下键盘才会稳定弹出
    focusSearchbar();
    requestAnimationFrame(function () {
      if (sheet.kind === 'search') focusSearchbar();
    });
  });
});

watch(function () { return sheet.presentCount; }, function () {
  if (sheet.kind !== 'search') return;
  configureSearchbar();
  nextTick(function () { focusSearchbar(); });
});

onBeforeUnmount(function () {
  clearTimeout(debounceTimer);
  debounceTimer = 0;
});
</script>
