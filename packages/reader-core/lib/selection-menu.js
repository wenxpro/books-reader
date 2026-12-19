// selection-menu.js — 原生选区菜单开关的 JS 适配层（Capacitor SelectionMenu 插件）
//
// 划线模式下，iPad App 在 WKWebView 原生层屏蔽系统选区菜单（拷贝 / 查询 / 翻译 / 分享），
// 只保留系统选区与拖动手柄；退出划线模式恢复。普通阅读、输入框与文本域不受影响。
// 网页 / PWA 没有这个插件时全部是 no-op，行为与现在一致（系统菜单照常出现）。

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
  let active = false;

  function send(next) {
    if (!plugin || typeof plugin.setActive !== 'function') return Promise.resolve(next);
    try {
      const ret = plugin.setActive({ active: next });
      return ret && typeof ret.then === 'function'
        ? ret.then(function () { return next; }).catch(function () { return next; })
        : Promise.resolve(next);
    } catch (err) {
      return Promise.resolve(next);
    }
  }

  // 页面加载时先复位：WebView 重载（例如划线模式下刷新）会留下原生的旧开关状态。
  if (plugin) send(false);

  return {
    isNative: !!plugin,
    isActive: function () { return active; },
    setActive: function (next) {
      const value = !!next;
      if (value === active) return Promise.resolve(value);
      active = value;
      return send(value);
    },
  };
}
