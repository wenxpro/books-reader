<template>
  <SheetShell kind="backup" title="备份与恢复" close-label="关闭备份与恢复">
    <p class="backup-lead">阅读进度、已读标记、书签与笔记/划线只保存在这台设备上。导出备份后，可在另一台设备（浏览器或原生 App）导入合并。</p>
    <div class="settings-group">
      <div class="setting-row"><span class="setting-label">已读章节</span><span class="backup-stat">{{ stats.read }}</span></div>
      <div class="setting-row"><span class="setting-label">书签</span><span class="backup-stat">{{ stats.marks }}</span></div>
      <div class="setting-row"><span class="setting-label">笔记 / 划线</span><span class="backup-stat">{{ stats.annotations }}</span></div>
    </div>
    <div class="settings-group settings-group--gap">
      <button type="button" class="setting-row setting-row--action" data-action="export-backup" @click="exportBackup">
        <span class="setting-label">导出备份文件</span><span class="setting-row-value">.json</span>
      </button>
      <button type="button" class="setting-row setting-row--action" data-action="copy-backup" @click="copyBackup">
        <span class="setting-label">复制备份文本</span><span class="setting-row-value">粘贴到别处导入</span>
      </button>
      <button type="button" class="setting-row setting-row--action" data-action="pick-backup-file" @click="pickFile">
        <span class="setting-label">导入备份文件</span><span class="setting-row-value">合并到当前进度</span>
      </button>
    </div>
    <input ref="fileInputRef" type="file" id="backup-file-input" accept=".json,application/json,text/plain" hidden @change="onFileChange">
    <details class="backup-paste">
      <summary>粘贴备份文本导入</summary>
      <textarea id="backup-paste-text" class="backup-textarea" rows="4" placeholder="在这里粘贴备份的 JSON 文本" v-model="pasteText"></textarea>
      <button type="button" class="ghost-btn backup-import-btn" data-action="import-backup-text" @click="importText">导入这段备份</button>
    </details>
    <p class="backup-note">导入只合并已读、阅读位置、书签与笔记/划线，不会覆盖本机外观设置，也不会删除已有记录；旧版（v1）备份仍可导入。</p>
  </SheetShell>
</template>

<script setup>
import { computed, ref } from 'vue';
import { backupStats, exportBackup, copyBackup, importBackupText, importBackupFile } from '../../core/backup.js';
import SheetShell from '../SheetShell.vue';

const fileInputRef = ref(null);
const pasteText = ref('');
const stats = computed(function () { return backupStats(); });

function pickFile() {
  const input = fileInputRef.value;
  if (!input) return;
  const byId = document.getElementById('backup-file-input');
  const el = input || byId;
  if (el && typeof el.click === 'function') el.click();
}

function onFileChange(e) {
  const el = e.target;
  const file = el && el.files && el.files[0];
  if (el) el.value = '';
  if (file) importBackupFile(file);
}

function importText() {
  importBackupText(pasteText.value);
}
</script>
