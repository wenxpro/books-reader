<template>
  <ion-modal :is-open="sheet.open" :keep-contents-mounted="true" :breakpoints="breakpoints" :initial-breakpoint="activeBp"
             :handle="true" :backdrop-dismiss="true" class="sheet-modal" :style="modalStyle"
             @didDismiss="onDismissed" @didPresent="onPresented">
    <component v-if="sheet.displayKind" :is="sheetComponents[sheet.displayKind]" :key="sheet.sessionId" v-bind="sheet.payload" />
  </ion-modal>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { IonModal } from '../ionic.js';
import { sheet, markSheetDismissed, markSheetPresented } from '../core/ui.js';
import TocSheet from './sheets/TocSheet.vue';
import SettingsSheet from './sheets/SettingsSheet.vue';
import AnnotationsSheet from './sheets/AnnotationsSheet.vue';
import ColorNamesSheet from './sheets/ColorNamesSheet.vue';
import SearchSheet from './sheets/SearchSheet.vue';
import HighlightActionsSheet from './sheets/HighlightActionsSheet.vue';
import PublicNoteSheet from './sheets/PublicNoteSheet.vue';
import NoteSheet from './sheets/NoteSheet.vue';
import BookmarksSheet from './sheets/BookmarksSheet.vue';
import BackupSheet from './sheets/BackupSheet.vue';

// 各面板首次打开时的默认高度（占模态容器高度比例）；内层 .sheet 高度按同一比例占满可见区域。
// 面板打开状态下切到另一个面板（如设置 → 分类名称）时沿用当前已展示的高度，避免底部留白。
const SHEET_CONFIG = {
  settings: { bp: 0.9 },
  toc: { bp: 0.86 },
  annotations: { bp: 0.86 },
  'color-names': { bp: 0.64 },
  search: { bp: 0.9 },
  'hl-actions': { bp: 0.64 },
  'public-note': { bp: 0.7 },
  note: { bp: 0.74 },
  bookmarks: { bp: 0.74 },
  backup: { bp: 0.84 },
};

const sheetComponents = {
  toc: TocSheet,
  settings: SettingsSheet,
  annotations: AnnotationsSheet,
  'color-names': ColorNamesSheet,
  search: SearchSheet,
  'hl-actions': HighlightActionsSheet,
  'public-note': PublicNoteSheet,
  note: NoteSheet,
  bookmarks: BookmarksSheet,
  backup: BackupSheet,
};

const activeBp = ref(0.86);

watch(function () { return sheet.open; }, function (open) {
  if (open) {
    const cfg = SHEET_CONFIG[sheet.displayKind] || { bp: 0.86 };
    activeBp.value = cfg.bp;
  }
}, { immediate: true });

const breakpoints = computed(function () { return [0, activeBp.value]; });
const modalStyle = computed(function () {
  return { '--sheet-bp': String(activeBp.value) };
});

watch(function () { return sheet.open; }, function (open) {
  document.documentElement.classList.toggle('sheet-open', !!open);
}, { immediate: true });

function onDismissed() {
  markSheetDismissed();
}

function onPresented() {
  markSheetPresented();
}
</script>
