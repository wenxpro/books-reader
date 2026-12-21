// selection-menu.js — 原生选区菜单开关的 JS 适配层（Capacitor SelectionMenu 插件）
//
// 划线模式下，iPad App 在 WKWebView 原生层屏蔽系统选区菜单（拷贝 / 查询 / 翻译 / 分享），
// 只保留系统选区与拖动手柄；退出划线模式恢复。普通阅读、输入框与文本域不受影响。
// 网页 / PWA 没有这个插件时全部是 no-op，行为与现在一致（系统菜单照常出现）。
//
// 用户在设置里关掉「划线时隐藏系统菜单」后，偏好写入 localStorage（独立于阅读状态，
// 不进入备份），即使原生插件可用也不再开启屏蔽，作为 iOS 升级后的手动回退开关。

export const SELECTION_MENU_PLUGIN = 'SelectionMenu';
export const SELECTION_MENU_PREF_KEY = 'books-zh:selection-menu';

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

function readEnabled(storage) {
  try {
    return !(storage && storage.getItem(SELECTION_MENU_PREF_KEY) === 'off');
  } catch (err) {
    return true;
  }
}

function writeEnabled(storage, enabled) {
  try {
    if (storage) storage.setItem(SELECTION_MENU_PREF_KEY, enabled ? 'on' : 'off');
  } catch (err) {
    // 隐私模式等写入失败时保持本次会话内的开关状态即可
  }
}

export function createSelectionMenuController(options = {}) {
  const win = options.win || (typeof globalThis !== 'undefined' ? globalThis : null);
  const plugin = options.plugin || (win ? getPlugin(win) : null);
  const storage = options.storage || (win && win.localStorage) || null;
  let active = false;
  let applied = false;
  let enabled = readEnabled(storage);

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

  // 只有「用户没关开关」且「当前在划线模式」时才真正开启原生屏蔽。
  function apply() {
    const want = enabled && active;
    if (want === applied) return Promise.resolve(want);
    applied = want;
    return send(want);
  }

  // 页面加载时先复位：WebView 重载（例如划线模式下刷新）会留下原生的旧开关状态。
  if (plugin) send(false);

  return {
    isNative: !!plugin,
    isEnabled: function () { return enabled; },
    setEnabled: function (next) {
      const value = !!next;
      if (value === enabled) return enabled;
      enabled = value;
      writeEnabled(storage, enabled);
      if (plugin) apply();
      return enabled;
    },
    isActive: function () { return active; },
    setActive: function (next) {
      const value = !!next;
      if (value === active) return Promise.resolve(value);
      active = value;
      return apply();
    },
    // 原生插件自检：安装 / 各入口 swizzle 是否成功、当前是否 active。
    // 旧版本 App 没有这个方法时返回 null，界面显示「状态未知」。
    getStatus: function () {
      if (!plugin || typeof plugin.getStatus !== 'function') return Promise.resolve(null);
      try {
        const ret = plugin.getStatus();
        if (ret && typeof ret.then === 'function') {
          return ret.then(function (st) { return st || null; }).catch(function () { return null; });
        }
        return Promise.resolve(ret || null);
      } catch (err) {
        return Promise.resolve(null);
      }
    },
  };
}
