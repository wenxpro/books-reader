/**
 * DSH 嵌入模式主题桥（reader-core 自带，由 index.html 直接引用）。
 *
 * 当阅读器运行在 DeepSeek Harness 宿主的同源 iframe 中、且宿主 body 提供
 * --dsw-* 设计令牌时启用：
 *   1. 把宿主当前解析后的 --dsw-* 令牌复制到本文档根元素（供 host/dsh-base.css 使用）；
 *   2. 标记 data-dsh-embed / data-dsh-theme / data-ios-theme，启用 host/dsh-base.css 与
 *      host/dsh-final.css 的嵌入布局，并跟随宿主浅色 / 深色切换（外观令牌来自 theme-ios.css）；
 *   3. 监听宿主主题切换（body[data-ds-dark-theme]、行内 token、平台属性）并实时同步。
 *
 * 非同源、非 DSH 宿主或读取失败时静默退出，独立 Web / PWA / 原生 App 保持原样。
 */
(function () {
  'use strict'

  var root = document.documentElement
  if (!root || root.hasAttribute('data-dsh-embed')) return

  var parentWin
  var parentDoc
  var parentBody
  try {
    parentWin = window.parent
    if (!parentWin || parentWin === window) return
    parentDoc = parentWin.document
    parentBody = parentDoc && parentDoc.body
  } catch (err) {
    return
  }
  if (!parentBody || typeof parentWin.getComputedStyle !== 'function') return

  var probe = ''
  try {
    probe = parentWin.getComputedStyle(parentBody).getPropertyValue('--dsw-alias-bg-base').trim()
  } catch (err) {
    probe = ''
  }
  if (!probe) return

  // 需要从宿主复制的设计令牌（按 DSH 0.2.2-rc.5 的 dsh-client-ui-theme 核对）。
  var TOKENS = [
    '--dsw-font-family',
    '--dsw-alias-bg-base',
    '--dsw-alias-bg-layer-1',
    '--dsw-alias-bg-layer-2',
    '--dsw-alias-bg-layer-3',
    '--dsw-alias-bg-module-platform',
    '--dsw-alias-bg-mask-1',
    '--dsw-specific-sidebar-fill',
    '--dsw-alias-label-primary',
    '--dsw-alias-label-secondary',
    '--dsw-alias-label-tertiary',
    '--dsw-alias-label-primary-foreground',
    '--dsw-alias-border-l1',
    '--dsw-alias-border-l2',
    '--dsw-alias-border-l3',
    '--dsw-alias-border-l4',
    '--dsw-alias-border-selected',
    '--dsw-alias-brand-primary',
    '--dsw-alias-brand-primary-invert',
    '--dsw-alias-brand-primary-new-colorprimary-new-color',
    '--dsw-alias-link',
    '--dsw-alias-button-primary-fill',
    '--dsw-alias-button-primary-hover',
    '--dsw-alias-button-info-fill',
    '--dsw-alias-button-info-hover',
    '--dsw-alias-interactive-bg-hover',
    '--dsw-alias-interactive-bg-active',
    '--dsw-alias-interactive-bg-hover-solid',
    '--dsw-alias-card-fill',
    '--dsw-alias-card-fill-hover',
    '--dsw-alias-markdown-code-block',
    '--dsw-alias-markdown-code-block-banner',
    '--dsw-alias-markdown-tag',
    '--dsw-alias-state-business-primary',
    '--dsw-alias-state-success-primary',
    '--dsw-alias-state-success-secondary',
    '--dsw-alias-state-warn-primary',
    '--dsw-alias-state-error-primary',
    '--dsw-alias-toast-bg',
    '--dsw-alias-toast-label',
    '--dsw-alias-scrollbar-bg-l1',
    '--dsw-alias-scrollbar-hover-l1',
    '--dsw-radius-xs',
    '--dsw-radius-sm',
    '--dsw-radius-md',
    '--dsw-radius-lg',
    '--dsw-radius-xl',
    '--dsw-radius-panel',
    '--dsw-shadow-lv1',
    '--dsw-shadow-lv2',
    '--dsw-shadow-lv3',
  ]

  var DARK_ATTR = 'data-ds-dark-theme'

  function isDarkColor(value) {
    value = String(value || '').trim()
    var rgb = null
    var hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value)
    if (hex) {
      var h = hex[1]
      if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2]
      rgb = [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 1]
    } else {
      var m = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:\s*[,/]\s*([\d.]+))?/.exec(value)
      if (m) rgb = [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])]
    }
    // 透明色（例如 Electron 里 body 背景交给布局容器绘制）不参与明暗判断
    if (!rgb || rgb[3] < 0.5) return false
    return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2] < 128
  }

  function copyTokens() {
    var cs
    try {
      cs = parentWin.getComputedStyle(parentBody)
    } catch (err) {
      return
    }
    var bgToken = cs.getPropertyValue('--dsw-alias-bg-base').trim()
    var dark = parentBody.hasAttribute(DARK_ATTR) || isDarkColor(bgToken || cs.backgroundColor)
    root.setAttribute('data-dsh-embed', '')
    root.setAttribute('data-dsh-theme', dark ? 'dark' : 'light')
    root.setAttribute('data-ios-theme', dark ? 'dark' : 'light')
    root.style.colorScheme = dark ? 'dark' : 'light'
    for (var i = 0; i < TOKENS.length; i++) {
      var name = TOKENS[i]
      var value = cs.getPropertyValue(name).trim()
      if (value) root.style.setProperty(name, value)
    }
  }

  // DSH 里阅读器不需要 PWA 安装与 Service Worker 离线壳：禁用注册，避免旧缓存残留。
  try {
    if (typeof navigator !== 'undefined' && navigator.serviceWorker) {
      navigator.serviceWorker.register = function () {
        return new Promise(function () {})
      }
    }
  } catch (err) { /* 忽略只读实现 */ }

  copyTokens()

  // MutationObserver 已按批次合并变更；直接在回调里同步，避免窗口退到后台时
  // requestAnimationFrame 被暂停导致主题切换延迟。
  function syncTheme() {
    copyTokens()
  }

  try {
    var bodyObserver = new parentWin.MutationObserver(syncTheme)
    bodyObserver.observe(parentBody, {
      attributes: true,
      attributeFilter: [DARK_ATTR, 'style', 'class'],
    })
    var rootObserver = new parentWin.MutationObserver(syncTheme)
    rootObserver.observe(parentDoc.documentElement, {
      attributes: true,
      attributeFilter: ['style', 'class', 'data-theme', 'data-platform'],
    })
    if (typeof parentWin.matchMedia === 'function') {
      var mq = parentWin.matchMedia('(prefers-color-scheme: dark)')
      if (mq && typeof mq.addEventListener === 'function') mq.addEventListener('change', syncTheme)
      else if (mq && typeof mq.addListener === 'function') mq.addListener(syncTheme)
    }
    if (typeof parentWin.addEventListener === 'function') {
      parentWin.addEventListener('pageshow', syncTheme)
    }
  } catch (err) { /* 观察失败不影响首帧主题 */ }
})()
