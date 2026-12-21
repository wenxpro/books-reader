// 设置相关动作：切换正文版本（原文 / 白话 / 对照）与恢复默认设置
import { updateSettings } from './app-state.js';
import { reader, readerTextMode, scrollAnchor, afterChapterBodyChange } from './reader.js';
import { tts } from './tts.js';
import { TEXT_MODES, DEFAULT_SETTINGS } from '../../lib/state.js';

export function setTextMode(mode) {
  if (!TEXT_MODES.includes(mode)) return;
  const before = readerTextMode();
  if (before === mode) return;
  const anchor = reader.ctx ? scrollAnchor() : null;
  if (reader.ctx && tts.getInfo().state !== 'idle') tts.stop();
  updateSettings({ textMode: mode });
  if (reader.ctx) afterChapterBodyChange(anchor);
}

export function resetSettings() {
  const before = readerTextMode();
  const anchor = reader.ctx ? scrollAnchor() : null;
  updateSettings(Object.assign({}, DEFAULT_SETTINGS));
  if (reader.ctx && readerTextMode() !== before) {
    if (tts.getInfo().state !== 'idle') tts.stop();
    afterChapterBodyChange(anchor);
  }
}
