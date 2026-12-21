// selection-menu.js — 原生选区菜单增强的 JS 适配层（Capacitor SelectionMenu 插件）
//
// iPad App 在 WKWebView 原生层把「划线」「写笔记」插入系统选区菜单，保留系统的拷贝 / 查询 /
// 翻译 / 分享，动作通过 window.__selectionMenuAction('highlight' | 'note') 回调网页端。
// 网页 / PWA / Android（无插件）或原生入口未安装（旧系统等）时，app.js 自动改用底部选区操作条。

export const SELECTION_MENU_PLUGIN = 'SelectionMenu';

function getPlugin(win) {
  const cap = win && win.Capacitor;
  if (!cap || typeof cap.isNativePlatform !== 'function' || !cap.isNativePlatform()) return null;
  if (typeof cap.isPluginAvailable === 'function' && !cap.isPluginAvailable(SELECTION_MENU_PLUGIN)) {
    if (!(cap.Plugins && cap.Plugins[SELECTION_MENU_PLUGIN])) return null;
  }
  if (cap.Plugins && cap.Plugins[SELECTION_MENU_PLUGIN]) return cap.Plugins[SELECTION_MENU_PLUGIN];
  if (typeof cap.registerPlugin === 'function') {
    try {
      return cap.registerPlugin(SELECTION_MENU_PLUGIN);
    } catch (err) {
      return null;
    }
  }
  return null;
}

export function createSelectionMenuController(options = {}) {
  const win = options.win || (typeof globalThis !== 'undefined' ? globalThis : null);
  const plugin = options.plugin || (win ? getPlugin(win) : null);

  function readStatus() {
    if (!plugin || typeof plugin.getStatus !== 'function') return Promise.resolve(null);
    try {
      const ret = plugin.getStatus();
      const promise = ret && typeof ret.then === 'function' ? ret : Promise.resolve(ret);
      return promise.then(function (st) {
        return st && typeof st === 'object' ? st : null;
      }).catch(function () { return null; });
    } catch (err) {
      return Promise.resolve(null);
    }
  }

  // 初始化时先触发一次原生自检（installIfNeeded 幂等），让 app.js 尽早拿到结果。
  const initialStatus = plugin ? readStatus() : Promise.resolve(null);

  return {
    isNative: !!plugin,
    getStatus: function () { return plugin ? readStatus() : Promise.resolve(null); },
    // 原生菜单增强是否真的安装成功；false 时网页端显示底部选区工具条兜底。
    hasNativeMenu: function () {
      if (!plugin) return Promise.resolve(false);
      return initialStatus.then(function (st) {
        if (st) return !!st.installed;
        return readStatus().then(function (next) { return !!(next && next.installed); });
      });
    },
    // 白话模式等不可划线场景下，让原生菜单不再插入「划线 / 写笔记」。
    setActionsEnabled: function (enabled) {
      const value = !!enabled;
      if (!plugin || typeof plugin.setActionsEnabled !== 'function') return Promise.resolve(value);
      try {
        const ret = plugin.setActionsEnabled({ enabled: value });
        return ret && typeof ret.then === 'function'
          ? ret.then(function () { return value; }).catch(function () { return value; })
          : Promise.resolve(value);
      } catch (err) {
        return Promise.resolve(value);
      }
    },
  };
}
