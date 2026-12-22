<template>
  <SheetShell kind="settings" title="阅读设置" close-label="关闭设置">
    <div class="settings-group">
      <div class="setting-row">
        <span class="setting-label">字号</span>
        <div class="stepper">
          <button type="button" class="step-btn" data-action="font-dec" aria-label="减小字号" @click="changeFontSize(-1)">−</button>
          <output class="step-value" id="font-value" aria-live="polite">{{ settings.fontSize }}</output>
          <button type="button" class="step-btn" data-action="font-inc" aria-label="增大字号" @click="changeFontSize(1)">＋</button>
        </div>
      </div>
      <div class="setting-row">
        <span class="setting-label">主题</span>
        <div class="segmented" role="group" aria-label="主题">
          <button v-for="t in themes" :key="t.value" type="button" class="seg-btn" data-action="set-theme"
                  :data-value="t.value" :aria-pressed="settings.theme === t.value ? 'true' : 'false'"
                  @click="updateSettings({ theme: t.value })">{{ t.label }}</button>
        </div>
      </div>
      <div class="setting-row">
        <span class="setting-label">行距</span>
        <div class="segmented" role="group" aria-label="行距">
          <button v-for="l in lineHeights" :key="l.value" type="button" class="seg-btn" data-action="set-leading"
                  :data-value="l.value" :aria-pressed="settings.lineHeight === Number(l.value) ? 'true' : 'false'"
                  @click="updateSettings({ lineHeight: Number(l.value) })">{{ l.label }}</button>
        </div>
      </div>
      <div class="setting-row">
        <span class="setting-label">字体</span>
        <div class="segmented" role="group" aria-label="字体">
          <button v-for="f in fonts" :key="f.value" type="button" class="seg-btn" data-action="set-font"
                  :data-value="f.value" :aria-pressed="settings.fontFamily === f.value ? 'true' : 'false'"
                  @click="updateSettings({ fontFamily: f.value })">{{ f.label }}</button>
        </div>
      </div>
      <div v-if="hasPlain" class="setting-row">
        <span class="setting-label">正文版本</span>
        <div class="segmented" role="group" aria-label="正文版本">
          <button v-for="m in textModes" :key="m.value" type="button" class="seg-btn" data-action="set-text-mode"
                  :data-value="m.value" :aria-pressed="modeNow === m.value ? 'true' : 'false'"
                  @click="setTextMode(m.value)">{{ m.label }}</button>
        </div>
      </div>
      <div class="setting-row">
        <span class="setting-label">公共笔记</span>
        <div class="segmented" role="group" aria-label="公共笔记范围">
          <button v-for="p in publicScopes" :key="p.value" type="button" class="seg-btn" data-action="set-public-notes"
                  :data-value="p.value" :aria-pressed="settings.publicNotes === p.value ? 'true' : 'false'"
                  @click="setPublicNotesScope(p.value)">{{ p.label }}</button>
        </div>
      </div>
      <div class="setting-row">
        <span class="setting-label">朗读音色</span>
        <div class="voice-pick">
          <select class="setting-select" id="tts-voice" data-action="tts-voice" aria-label="朗读音色"
                  :value="settings.ttsVoice" @change="onVoiceChange">
            <option value="">自动选择</option>
            <option v-for="v in voiceOptions" :key="v.voiceURI" :value="v.voiceURI">{{ v.name }}</option>
          </select>
          <button type="button" class="ghost-btn voice-preview-btn" id="tts-preview-btn" data-action="tts-preview" @click="previewCurrentVoice">试听</button>
        </div>
      </div>
      <div class="setting-row">
        <span class="setting-label">语速</span>
        <div class="segmented segmented--rates" role="group" aria-label="朗读语速">
          <button v-for="r in TTS_RATES" :key="r" type="button" class="seg-btn" data-action="set-tts-rate"
                  :data-value="String(r)" :aria-pressed="Number(settings.ttsRate) === r ? 'true' : 'false'"
                  @click="selectTtsRate(r)">{{ formatRate(r) }}</button>
        </div>
      </div>
    </div>

    <div class="settings-group settings-group--gap">
      <button type="button" class="setting-row setting-row--action" data-action="open-annotations" aria-haspopup="dialog" @click="openAnnotations">
        <span class="setting-label">笔记与划线</span>
        <span class="setting-row-value">{{ annotationValue }}</span>
      </button>
      <button type="button" class="setting-row setting-row--action" data-action="edit-color-names" aria-haspopup="dialog" @click="editColorNames">
        <span class="setting-label">划线分类名称</span>
        <span class="setting-row-value">按颜色命名</span>
      </button>
      <button type="button" class="setting-row setting-row--action" data-action="backup" aria-haspopup="dialog" @click="openBackupSheet">
        <span class="setting-label">备份与恢复</span>
        <span class="setting-row-value">导出 / 导入</span>
      </button>
    </div>

    <div class="setting-foot">
      <button type="button" class="text-link" data-action="reset-settings" @click="resetSettings">恢复默认设置</button>
      <span class="setting-tip">设置会自动保存在这台手机上</span>
    </div>
  </SheetShell>
</template>

<script setup>
import { computed, watch, onMounted } from 'vue';
import { app, updateSettings, changeFontSize } from '../../core/app-state.js';
import { readState, effectiveMode } from '../../core/reader.js';
import { setTextMode, resetSettings } from '../../core/settings-actions.js';
import { currentBookAnnotationGroups, openAnnotationsSheet } from '../../core/annotations.js';
import { setPublicNotesScope } from '../../core/public-notes.js';
import { openSheet } from '../../core/ui.js';
import { openBackupSheet } from '../../core/backup.js';
import {
  ttsVoices, refreshVoicesForSettings, previewCurrentVoice, selectTtsRate, formatRate,
} from '../../core/tts.js';
import { TTS_RATES } from '../../../lib/state.js';
import { listLocalMandarinVoices } from '../../../lib/tts.js';
import SheetShell from '../SheetShell.vue';

const themes = [
  { value: 'paper', label: '浅色' },
  { value: 'white', label: '纯白' },
  { value: 'night', label: '深色' },
];
const lineHeights = [
  { value: '1.7', label: '紧' },
  { value: '1.9', label: '适中' },
  { value: '2.1', label: '松' },
];
const fonts = [
  { value: 'serif', label: '宋体' },
  { value: 'sans', label: '黑体' },
];
const textModes = [
  { value: 'original', label: '原文' },
  { value: 'plain', label: '白话' },
  { value: 'parallel', label: '对照' },
];
const publicScopes = [
  { value: 'off', label: '关闭' },
  { value: 'curated', label: '精选' },
  { value: 'all', label: '全部' },
];

const settings = computed(function () { return app.state.settings; });
const hasPlain = computed(function () {
  return !!(readState.plainParagraphs && readState.plainParagraphs.length);
});
const modeNow = computed(function () { return effectiveMode.value; });
const annotationValue = computed(function () {
  const count = currentBookAnnotationGroups().length;
  return count > 0 ? '共 ' + count + ' 条' : '暂无';
});
const voiceOptions = computed(function () {
  return listLocalMandarinVoices(ttsVoices.value).map(function (v) {
    return { voiceURI: v.voiceURI, name: v.name || v.voiceURI || '未命名音色' };
  });
});

// 选中的音色已不可用时回到自动选择（与旧版刷新下拉行为一致）
watch([voiceOptions, function () { return settings.value.ttsVoice; }], function (vals) {
  const options = vals[0];
  const cur = vals[1];
  if (cur && options.length && !options.some(function (v) { return v.voiceURI === cur; })) {
    updateSettings({ ttsVoice: '' });
  }
});

function onVoiceChange(e) {
  updateSettings({ ttsVoice: e.target.value });
}

function openAnnotations() {
  openAnnotationsSheet('book');
}

function editColorNames() {
  openSheet('color-names', {});
}

onMounted(function () {
  refreshVoicesForSettings();
});
</script>
