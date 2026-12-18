// host-bridge.js — 阅读器内核与嵌入宿主（DSH 等）之间的 postMessage 协议桥。
// 协议版本与消息类型见 @wenxpro/books-reader-host-contract 的 EMBED_PROTOCOL：
//   阅读器 → 宿主：{ source: 'books-reader', type: 'ready', contract, version, hash }
//   宿主 → 阅读器：{ source: 'books-reader-host', type: 'refresh', contract }
// 只在同源父窗口（iframe 嵌入）中启用；独立打开时为空实现，不影响 Web / PWA / 原生 App。

export const HOST_BRIDGE_CONTRACT = 'books-reader-host/1';
export const HOST_BRIDGE = Object.freeze({
  contract: HOST_BRIDGE_CONTRACT,
  source: 'books-reader',
  hostSource: 'books-reader-host',
  version: 1,
  events: Object.freeze({ ready: 'ready' }),
  commands: Object.freeze({ refresh: 'refresh' }),
});

/**
 * 安装宿主桥。返回 { ready(extra), dispose() }。
 * @param {{ window?: Window }} [options]
 */
export function installHostBridge(options) {
  const win = (options && options.window) || (typeof window !== 'undefined' ? window : null);
  const noop = { ready() {}, dispose() {} };
  if (!win) return noop;

  let parent = null;
  try { parent = win.parent; } catch (err) { parent = null; }
  if (!parent || parent === win) return noop;

  let sameOrigin = false;
  let origin = '';
  try {
    origin = win.location.origin;
    sameOrigin = !!origin && parent.location.origin === origin;
  } catch (err) {
    sameOrigin = false;
  }
  // 跨源嵌入无法安全校验消息来源，也不向任意父页面广播协议事件。
  if (!sameOrigin) return noop;

  let disposed = false;

  function onMessage(event) {
    if (disposed) return;
    if (!event || event.source !== parent || event.origin !== origin) return;
    const data = event.data;
    if (!data || typeof data !== 'object') return;
    if (data.source !== HOST_BRIDGE.hostSource) return;
    if (data.contract !== HOST_BRIDGE.contract) return;
    if (data.type === HOST_BRIDGE.commands.refresh) {
      win.location.reload();
    }
  }

  win.addEventListener('message', onMessage);

  function ready(extra) {
    if (disposed) return;
    const payload = {
      source: HOST_BRIDGE.source,
      type: HOST_BRIDGE.events.ready,
      contract: HOST_BRIDGE.contract,
      version: HOST_BRIDGE.version,
      hash: win.location.hash || '',
    };
    if (extra && typeof extra === 'object') Object.assign(payload, extra);
    try {
      parent.postMessage(payload, origin);
    } catch (err) { /* 忽略 */ }
  }

  return {
    ready,
    dispose() {
      if (disposed) return;
      disposed = true;
      win.removeEventListener('message', onMessage);
    },
  };
}
