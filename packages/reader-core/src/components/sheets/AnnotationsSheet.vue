<template>
  <SheetShell kind="annotations" title="笔记与划线" :sub="sub" close-label="关闭笔记与划线">
    <div class="ann-tabs" role="tablist" aria-label="笔记来源">
      <button type="button" class="ann-tab" :class="{ 'is-active': tab === 'mine' }" role="tab"
              data-action="annotations-tab" data-tab="mine" :aria-selected="tab === 'mine' ? 'true' : 'false'" @click="switchTab('mine')">我的</button>
      <button type="button" class="ann-tab" :class="{ 'is-active': tab === 'plaza' }" role="tab"
              data-action="annotations-tab" data-tab="plaza" :aria-selected="tab === 'plaza' ? 'true' : 'false'" @click="switchTab('plaza')">广场</button>
    </div>

    <template v-if="tab === 'mine'">
      <div v-if="groups.length" class="ann-filters" role="group" aria-label="按颜色筛选">
        <button type="button" class="ann-filter" :class="{ 'is-active': filter === 'all' }" data-action="annotation-filter" data-color="all"
                :aria-pressed="filter === 'all' ? 'true' : 'false'" @click="filter = 'all'">
          <span class="ann-filter-label">全部</span><span class="ann-filter-count">{{ counts.all }}</span>
        </button>
        <button v-for="id in HIGHLIGHT_COLORS" :key="id" type="button" class="ann-filter ann-filter--color"
                :class="{ 'is-active': filter === id, 'is-empty': !counts[id] }" data-action="annotation-filter" :data-color="id"
                :aria-pressed="filter === id ? 'true' : 'false'" @click="filter = id">
          <span class="ann-filter-dot" :data-color="id"></span>
          <span class="ann-filter-label">{{ colorLabel(id) }}</span>
          <span class="ann-filter-count">{{ counts[id] }}</span>
        </button>
      </div>

      <p v-if="!groups.length" class="ann-empty">还没有划线或笔记。在正文选中文字后，点「划线」或「写笔记」。</p>
      <p v-else-if="!filtered.length" class="ann-empty">这个颜色还没有划线，换一个颜色看看。</p>
      <ol v-else class="ann-list">
        <li v-for="g in filtered" :key="g.id" class="ann-item">
          <a class="ann-card" :href="readHash(g.bookId, g.editionId, g.chapter, g.paragraph)" :data-ann-id="g.id" :data-color="g.color">
            <span class="ann-dot" :data-color="g.color" aria-hidden="true"></span>
            <span class="ann-main">
              <span class="ann-meta">{{ cardMeta(g) }}</span>
              <span class="ann-quote" :data-color="g.color">{{ g.exact }}</span>
              <span v-if="g.note" class="ann-note">{{ g.note }}</span>
            </span>
            <span class="ann-chevron" aria-hidden="true"><AppIcon name="chevron" /></span>
          </a>
        </li>
      </ol>
    </template>

    <template v-else>
      <div class="pub-toolbar">
        <div class="pub-toolbar-row">
          <div class="segmented pub-scope" role="group" aria-label="广场范围">
            <button v-for="s in plazaScopes" :key="s.value" type="button" class="seg-btn" data-action="plaza-scope"
                    :data-value="s.value" :aria-pressed="plazaScope === s.value ? 'true' : 'false'" @click="setPlazaScope(s.value)">{{ s.label }}</button>
          </div>
          <label class="pub-search">
            <span class="search-box-icon"><AppIcon name="search" /></span>
            <input class="plaza-query" id="plaza-query" type="search" placeholder="搜索笔记或摘录" aria-label="搜索公共笔记" v-model="query" autocomplete="off" />
          </label>
        </div>
        <div class="pub-toolbar-row pub-toolbar-row--selects">
          <select class="pub-select" id="plaza-book" aria-label="按书筛选" v-model="bookFilter">
            <option value="">全部书籍</option>
            <option v-for="b in bookOptions" :key="b.id" :value="b.id">{{ b.title }}</option>
          </select>
          <select class="pub-select" id="plaza-contributor" aria-label="按贡献者筛选" v-model="contributorFilter">
            <option value="">全部贡献者</option>
            <option v-for="c in contributorOptions" :key="c.id" :value="c.id">{{ c.name }}（{{ c.count }}）</option>
          </select>
        </div>
      </div>

      <div v-if="plazaAll.length" class="ann-filters" role="group" aria-label="按颜色筛选公共笔记">
        <button type="button" class="ann-filter" :class="{ 'is-active': colorFilter === 'all' }" data-action="plaza-color" data-color="all"
                :aria-pressed="colorFilter === 'all' ? 'true' : 'false'" @click="colorFilter = 'all'">
          <span class="ann-filter-label">全部</span><span class="ann-filter-count">{{ plazaColorCounts.all }}</span>
        </button>
        <button v-for="id in HIGHLIGHT_COLORS" :key="id" type="button" class="ann-filter ann-filter--color"
                :class="{ 'is-active': colorFilter === id, 'is-empty': !plazaColorCounts[id] }" data-action="plaza-color" :data-color="id"
                :aria-pressed="colorFilter === id ? 'true' : 'false'" @click="colorFilter = id">
          <span class="ann-filter-dot" :data-color="id"></span>
          <span class="ann-filter-label">{{ colorLabel(id) }}</span>
          <span class="ann-filter-count">{{ plazaColorCounts[id] }}</span>
        </button>
      </div>

      <p v-if="plazaLoading" class="ann-empty">正在加载公共笔记…</p>
      <p v-else-if="publicNotes.manifestState === 'missing'" class="ann-empty">当前内容目录未收录公共笔记（data/public-notes/manifest.json）。</p>
      <p v-else-if="publicNotes.manifestState === 'error'" class="ann-empty">公共笔记清单加载失败：{{ publicNotes.manifestError || '请稍后再试' }}</p>
      <p v-else-if="!plazaAll.length" class="ann-empty">还没有公共笔记投稿。</p>
      <p v-else-if="!plazaFiltered.length" class="ann-empty">没有符合筛选的公共笔记。</p>
      <ol v-else class="ann-list pub-plaza-list">
        <li v-for="e in plazaFiltered" :key="e.id" class="ann-item pub-item">
          <a class="ann-card pub-card" :href="pubHref(e)" :data-pub-id="e.id" :data-kind="e.kind" :data-color="e.color || ''">
            <span v-if="e.kind === 'annotation'" class="ann-dot" :data-color="e.color" aria-hidden="true"></span>
            <span v-else class="pub-bookmark-dot" aria-hidden="true">签</span>
            <span class="ann-main">
              <span class="ann-meta">{{ pubMeta(e) }} · {{ e.contributor.name }} · 公共{{ e.kind === 'bookmark' ? '书签' : '笔记' }}</span>
              <span class="ann-quote" :data-color="e.color || 'amber'">{{ e.kind === 'bookmark' ? (e.text || '（无摘录）') : (e.excerpt || e.exact) }}</span>
              <span v-if="e.kind === 'annotation' && e.note" class="ann-note">{{ e.note }}</span>
              <span v-else-if="e.kind === 'annotation'" class="ann-note pub-note-empty">仅划线</span>
            </span>
            <span class="ann-chevron" aria-hidden="true"><AppIcon name="chevron" /></span>
          </a>
          <button type="button" class="ghost-btn pub-copy-btn"
                  :data-action="e.kind === 'bookmark' ? 'copy-public-bookmark' : 'copy-public-annotation'" @click="copyPlaza(e)">{{ e.kind === 'bookmark' ? '抄入书签' : '抄入我的笔记' }}</button>
        </li>
      </ol>
    </template>
  </SheetShell>
</template>

<script setup>
import { computed, ref } from 'vue';
import { app, findBook, findEdition, bookUnit } from '../../core/app-state.js';
import { listAnnotations, annotationEditionOrder } from '../../core/annotations.js';
import {
  publicNotes, plazaEntries, ensurePlazaLoaded, copyPublicAnnotationToMine, copyPublicBookmarkToMine,
} from '../../core/public-notes.js';
import { colorLabel } from '../../core/highlight-colors.js';
import { HIGHLIGHT_COLORS } from '../../../lib/state.js';
import { groupAnnotationsForList, annotationColorCounts, filterAnnotationGroups, formatAnnotationParagraphs } from '../../../lib/annotation-list.js';
import { filterPublicEntries, publicContributors } from '../../../lib/public-notes.js';
import { readHash } from '../../../lib/router.js';
import SheetShell from '../SheetShell.vue';
import AppIcon from '../AppIcon.vue';

const props = defineProps({
  scope: { type: String, default: 'book' },
  bookId: { type: String, default: '' },
});

const tab = ref('mine');
const filter = ref('all');
const all = computed(function () { return props.scope === 'all'; });
const currentBook = computed(function () {
  return props.scope === 'book' ? findBook(props.bookId) : null;
});
const groups = computed(function () {
  const list = props.scope === 'all' ? listAnnotations(app.state) : listAnnotations(app.state, props.bookId);
  return groupAnnotationsForList(list, { order: annotationEditionOrder() });
});
const counts = computed(function () { return annotationColorCounts(groups.value); });
const filtered = computed(function () { return filterAnnotationGroups(groups.value, filter.value); });
const scopeName = computed(function () {
  if (all.value) return '全部书籍';
  return currentBook.value ? currentBook.value.title : '';
});

// ---------- 广场 ----------
const plazaScopes = [
  { value: 'curated', label: '精选' },
  { value: 'all', label: '全部投稿' },
];
const plazaScope = ref('curated');
const colorFilter = ref('all');
const bookFilter = ref('');
const contributorFilter = ref('');
const query = ref('');
const plazaAll = computed(function () { return plazaEntries(plazaScope.value); });
const bookOptions = computed(function () {
  const ids = publicNotes.manifest && publicNotes.manifest.books ? Object.keys(publicNotes.manifest.books) : [];
  return ids.map(function (id) {
    const b = findBook(id);
    return { id, title: b ? b.title : id };
  });
});
const contributorOptions = computed(function () { return publicContributors(plazaAll.value); });
const plazaFiltered = computed(function () {
  return filterPublicEntries(plazaAll.value, {
    bookId: bookFilter.value,
    contributorId: contributorFilter.value,
    color: colorFilter.value,
    query: query.value,
  });
});
const plazaColorCounts = computed(function () {
  const out = { all: plazaAll.value.length };
  HIGHLIGHT_COLORS.forEach(function (c) { out[c] = 0; });
  plazaAll.value.forEach(function (e) {
    if (e.kind === 'annotation' && out[e.color] != null) out[e.color] += 1;
  });
  return out;
});
const plazaLoading = computed(function () {
  if (publicNotes.manifestState === 'idle' || publicNotes.manifestState === 'loading') return true;
  if (publicNotes.manifestState !== 'ready') return false;
  const books = publicNotes.manifest && publicNotes.manifest.books ? Object.keys(publicNotes.manifest.books) : [];
  return books.some(function (id) {
    const entry = publicNotes.books[id + '@' + plazaScope.value];
    return !entry || entry.state === 'loading';
  });
});

const sub = computed(function () {
  if (tab.value === 'plaza') {
    return '公共笔记广场 · ' + (plazaScope.value === 'curated' ? '精选' : '全部投稿') + ' · 共 ' + plazaAll.value.length + ' 条';
  }
  return scopeName.value + ' · 共 ' + groups.value.length + ' 条';
});

function switchTab(next) {
  tab.value = next;
  if (next === 'plaza') ensurePlazaLoaded(plazaScope.value);
}

function setPlazaScope(next) {
  plazaScope.value = next;
  ensurePlazaLoaded(next);
}

function cardMeta(g) {
  const b = findBook(g.bookId) || currentBook.value;
  const e = b ? findEdition(b, g.editionId) : null;
  const c = e ? e.chapters.find(function (x) { return x.n === g.chapter; }) : null;
  const metaParts = [];
  if (all.value) metaParts.push(b ? b.title : g.bookId);
  metaParts.push(
    e ? e.name : g.editionId,
    c ? c.label + '　' + c.name : ('第 ' + g.chapter + ' ' + (b ? bookUnit(b) : '章')),
    formatAnnotationParagraphs(g.paragraph, g.paragraphEnd)
  );
  return metaParts.filter(Boolean).join(' · ');
}

function pubMeta(e) {
  const b = findBook(e.bookId);
  const ed = b ? findEdition(b, e.editionId) : null;
  const c = ed ? ed.chapters.find(function (x) { return x.n === e.chapter; }) : null;
  return [
    b ? b.title : e.bookId,
    ed ? ed.name : e.editionId,
    c ? c.label + '　' + c.name : ('第 ' + e.chapter + ' ' + (b ? bookUnit(b) : '章')),
  ].filter(Boolean).join(' · ');
}

function pubHref(e) {
  return readHash(e.bookId, e.editionId, e.chapter, e.paragraph);
}

function copyPlaza(e) {
  if (e.kind === 'bookmark') copyPublicBookmarkToMine(e);
  else copyPublicAnnotationToMine(e);
}
</script>
