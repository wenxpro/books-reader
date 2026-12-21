<template>
  <div class="view view--shelf">
    <header class="shelf-head shell">
      <div class="brand"><span class="brand-seal" aria-hidden="true">书</span><span>books-zh</span></div>
      <div class="shelf-head-actions">
        <span class="shelf-head-note">随身书房</span>
        <button type="button" class="icon-btn shelf-search-btn" data-action="search" aria-label="搜索全书" title="搜索全书" @click="openSearch">
          <AppIcon name="search" />
        </button>
        <button type="button" class="icon-btn shelf-notes-btn" data-action="open-all-annotations" aria-label="笔记与划线" title="笔记与划线" aria-haspopup="dialog" @click="openAllAnnotations">
          <AppIcon name="note" />
        </button>
        <button type="button" class="icon-btn shelf-backup-btn" data-action="backup" aria-label="备份与恢复" title="备份与恢复" @click="openBackup">
          <AppIcon name="download" />
        </button>
      </div>
    </header>
    <main id="main" class="shell" tabindex="-1">
      <section class="hero">
        <p class="hero-kicker">books-zh · 书房</p>
        <h1>把书装进口袋。</h1>
        <p class="hero-sub">来自仓库的公版书，按章回排版，手机直接读。</p>
      </section>
      <ContinueCard />
      <section class="shelf-list" aria-labelledby="shelf-heading">
        <div class="section-head"><h2 id="shelf-heading">书架</h2><span class="section-count">{{ books.length }} 本</span></div>
        <div class="book-grid">
          <BookCard v-for="b in books" :key="b.id" :book="b" />
        </div>
      </section>
      <button v-if="deferredInstall" type="button" class="install-btn" data-action="install" @click="installApp">安装到主屏幕</button>
      <footer class="site-foot">
        <p>公版原文 · 来自 books-zh 仓库 · 阅读器 {{ READER_BUILD }}</p>
        <p><a href="../README.md">仓库说明</a> · <a href="https://gitee.com/wenxpro/books-zh" target="_blank" rel="noopener noreferrer">Gitee 仓库 ↗</a></p>
      </footer>
    </main>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { app, deferredInstall } from '../core/app-state.js';
import { openSheet } from '../core/ui.js';
import { openAnnotationsSheet } from '../core/annotations.js';
import { openBackupSheet } from '../core/backup.js';
import { installApp } from '../core/global-events.js';
import { READER_BUILD } from '../core/config.js';
import AppIcon from '../components/AppIcon.vue';
import ContinueCard from '../components/ContinueCard.vue';
import BookCard from '../components/BookCard.vue';

const books = computed(function () {
  return (app.manifest && Array.isArray(app.manifest.books)) ? app.manifest.books : [];
});

function openSearch() {
  openSheet('search', {});
}

function openAllAnnotations() {
  openAnnotationsSheet('all');
}

function openBackup() {
  openBackupSheet();
}
</script>
