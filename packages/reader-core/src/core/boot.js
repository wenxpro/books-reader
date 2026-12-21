// 启动：加载书籍清单与关系数据、初始化主题 / 原生选区菜单 / 朗读音色 / Service Worker，然后进入路由
import { app, setRelations, applySettings, persist } from './app-state.js';
import { CHAPTER_CACHE } from './config.js';
import { installHostBridge } from '../../lib/host-bridge.js';
import { initNativeSelectionMenu } from './selection.js';
import { tts, initVoices } from './tts.js';
import { flushReader } from './reader.js';
import { showToast } from './ui.js';
import { onRoute } from './navigation.js';

function registerServiceWorker() {
  const cap = window.Capacitor;
  if (cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform()) return; // 原生 App 的书稿已打包在本地
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', function () {
    if (!hadController || reloading) return;
    // 新版本 Service Worker 接管：不在朗读时自动刷新一次拿新资源，朗读中则给出可点的提示，避免打断
    if (tts.supported && tts.getInfo().state !== 'idle') {
      showToast('新版本已就绪 · 点此刷新', function () {
        flushReader();
        location.reload();
      }, 12000);
      return;
    }
    reloading = true;
    flushReader();
    location.reload();
  });
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then(function (reg) {
    // PWA 长时间开着时，回到前台或重新聚焦就主动检查一次更新
    const check = function () { reg.update().catch(function () {}); };
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') check();
    });
    window.addEventListener('focus', check);
  }).catch(function (err) {
    console.warn('Service worker 注册失败：', err);
  });
}

export async function boot() {
  const hostBridge = installHostBridge();
  applySettings();
  initNativeSelectionMenu();
  app.boot = 'loading';
  app.bootError = '';

  try {
    const res = await fetch('data/library.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    if (!data || !Array.isArray(data.books)) throw new Error('书籍清单格式不对');
    app.manifest = data;
  } catch (err) {
    app.boot = 'error';
    app.bootError = (err && err.message) ? err.message : String(err);
    hostBridge.ready({ error: true });
    return;
  }

  try {
    const relRes = await fetch('data/relations.json', { cache: 'no-cache' });
    if (relRes.ok) {
      const relData = await relRes.json();
      setRelations(Array.isArray(relData && relData.relations) ? relData.relations : []);
    } else {
      setRelations([]);
    }
  } catch (err) {
    console.warn('跨书关联数据加载失败：', err);
    setRelations([]);
  }

  // 章节缓存版本升级后，清掉旧的「已缓存整本」标记，避免误显示为已缓存
  if (app.state.offline && Object.keys(app.state.offline).length && typeof caches !== 'undefined') {
    try {
      if (!(await caches.has(CHAPTER_CACHE))) {
        app.state.offline = {};
        persist();
      }
    } catch (err) { /* ignore */ }
  }

  initVoices();
  registerServiceWorker();
  onRoute();
  app.boot = 'ready';
  hostBridge.ready();
}
