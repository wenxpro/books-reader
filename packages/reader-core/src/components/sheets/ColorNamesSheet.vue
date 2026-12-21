<template>
  <SheetShell kind="color-names" title="划线分类名称" sub="给 5 种划线颜色起名字（如 金句 / 疑问 / 素材）；留空使用默认色名" close-label="关闭分类名称">
    <div class="color-name-list">
      <label v-for="id in HIGHLIGHT_COLORS" :key="id" class="color-name-row">
        <span class="color-name-dot" :data-color="id" aria-hidden="true"></span>
        <span class="color-name-default">{{ HIGHLIGHT_COLOR_LABELS[id] }}</span>
        <input class="color-name-input" type="text" :data-color="id" :maxlength="HIGHLIGHT_COLOR_NAME_MAX"
               v-model="draft[id]" :placeholder="HIGHLIGHT_COLOR_LABELS[id]" :aria-label="HIGHLIGHT_COLOR_LABELS[id] + '分类名称'" autocomplete="off">
      </label>
    </div>
    <div class="color-name-actions">
      <button type="button" class="ghost-btn" data-action="reset-color-names" @click="save(true)">恢复默认</button>
      <button type="button" class="primary-cta color-name-save" data-action="save-color-names" @click="save(false)">保存</button>
    </div>
    <p class="note-hint">分类名称只保存在本机，不随备份导出 / 导入。</p>
  </SheetShell>
</template>

<script setup>
import { reactive } from 'vue';
import { HIGHLIGHT_COLORS } from '../../../lib/state.js';
import { HIGHLIGHT_COLOR_LABELS, HIGHLIGHT_COLOR_NAME_MAX } from '../../../lib/selection-bar.js';
import { highlightColorNames, saveHighlightColorNames } from '../../core/highlight-colors.js';
import { closeSheet, showToast } from '../../core/ui.js';
import SheetShell from '../SheetShell.vue';

const draft = reactive({});
HIGHLIGHT_COLORS.forEach(function (id) {
  draft[id] = highlightColorNames.value[id] || HIGHLIGHT_COLOR_LABELS[id];
});

function save(resetDefaults) {
  const picked = {};
  HIGHLIGHT_COLORS.forEach(function (id) {
    picked[id] = resetDefaults ? HIGHLIGHT_COLOR_LABELS[id] : draft[id];
  });
  saveHighlightColorNames(picked);
  closeSheet();
  showToast(resetDefaults ? '已恢复默认分类名称' : '分类名称已保存');
}
</script>
