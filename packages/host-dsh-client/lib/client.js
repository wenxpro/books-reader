/**
 * DSH 书房插件（浏览器半侧，lazy-CJS bundle）。
 *
 * 注册槽位：
 *   1. sidebar.panellist  —— 左侧栏「书房 / Books」入口（选中主区 books-reader 面板）；
 *   2. main (key books-reader) —— 主区占位，测量阅读区矩形；
 *   3. shell.overlay (id books-reader.viewport) —— 常驻的 iframe 视口，按测量的矩形定位；
 *   4. plugins.row.config (key @wenxpro/dsh-books-reader#books-reader) —— DSH 插件配置页中的书库目录选择。
 *
 * 书稿内容从外部内容目录（data/library.json 或旧 reader/data/library.json 布局）实时读取，阅读器内核随
 * 服务端插件内置；通过 DSH 的 configForms 写入 profile 配置，服务端实时读取新目录。
 *
 * iframe 常驻、切换会话时仅隐藏（display:none）不卸载，因此：
 *   - 回到对话时书房页面还在，继续朗读不会被打断；
 *   - 再次打开书房保持上次阅读位置与页面状态。
 * 刷新按钮通过 books-reader-host/1 postMessage 协议通知阅读器重载（保留章节 hash），
 * 与 reader-core/host-manifest.json 的 protocol 字段保持一致。
 */
window.__ModuleLoader__.load({
  id: '@wenxpro/dsh-books-reader-client',
  factory(require) {
    const module = { exports: {} }
    const exports = module.exports
    const React = require('react')
    const h = React.createElement

    /** 面板 id：sidebar.panellist 的 id 与 main 主区的 key 必须一致。 */
    const PANEL_ID = 'books-reader'
    /** 语言字典命名空间。 */
    const NS = 'books-reader-client'
    /** 阅读器入口（由服务端插件注册的同源路由提供）。 */
    const READER_URL = '/books-reader/reader/index.html'
    /** 书库目录状态/校验 API。 */
    const STATUS_URL = '/books-reader/__dsh/status'
    /** 插件配置页插槽 key：bundle 包名#服务端 row id（见 DSH 插件管理器的 rowConfigKey）。 */
    const CONFIG_SLOT_KEY = '@wenxpro/dsh-books-reader#books-reader'
    /** 样式标签去重 key。 */
    const CSS_ID = '@wenxpro/dsh-books-reader-client/books-reader.css'
    /** 覆盖层 z-index：在应用框架内容之上、菜单/对话框层（1100）之下。 */
    const OVERLAY_Z_INDEX = 10
    /** 最近使用的书库目录（宿主页面 localStorage）。 */
    const RECENT_KEY = 'dsh-books-reader:recent-dirs'
    const RECENT_MAX = 5
    /** 嵌入协议（与 host-contract 的 EMBED_PROTOCOL / reader-core host-manifest.json 对齐）。 */
    const HOST_PROTOCOL = Object.freeze({
      contract: 'books-reader-host/1',
      source: 'books-reader-host',
      version: 1,
      refreshType: 'refresh',
      readyType: 'ready',
    })

    const zh = {
      nav: '书房',
      frameTitle: '书房',
      sourceTitle: '选择内容目录',
      sourceConfigTitle: '内容目录',
      sourceDesc: '阅读器内核随插件内置；书稿内容从外部目录实时读取。请选择包含 data/library.json（旧布局 reader/data/library.json 亦可）与书稿目录的内容目录。',
      sourceFieldLabel: '内容目录路径',
      sourcePlaceholder: '/path/to/content-dir',
      sourceChoose: '选择目录…',
      sourceApply: '保存并打开',
      sourceSave: '保存',
      sourceWorking: '处理中…',
      sourceHint: '也可以稍后在「插件 → 书房」的配置里切换目录。',
      sourceLoading: '正在检查内容目录…',
      sourceCurrent: '当前引用：',
      sourceRecent: '最近使用',
      sourceUnconfigured: '尚未选择内容目录。',
      sourceInvalidPrefix: '当前目录不可用：',
      sourceLoadError: '无法读取书房配置：',
      sourceReasonEmpty: '尚未选择内容目录。',
      sourceReasonNotFound: '目录不存在。',
      sourceReasonMissingReader: '目录不可用。',
      sourceReasonMissingLibrary: '目录里找不到 data/library.json（或旧布局 reader/data/library.json），请确认选择了内容目录。',
      sourceReasonInvalidLibrary: '目录里的 library.json 无效或缺少必要字段。',
      sourceReasonInvalid: '目录不是可用的内容目录。',
      sourcePickFailed: '打开目录选择器失败：',
      sourcePickUnavailable: '当前宿主不支持目录选择，请手动输入路径。',
      sourceUnavailable: '宿主配置服务尚未就绪，请稍后重试。',
      sourceRejected: '宿主拒绝了书库目录配置写入。',
      sourceNotApplied: '配置已保存但尚未生效，请稍后重试。',
      sourceSaveFailed: '保存书库目录失败：',
      refresh: '刷新',
      refreshTitle: '刷新阅读器（重新加载当前书库）',
      switchShort: '内容目录',
      switchTitle: '切换内容目录',
      switchApply: '保存并切换',
      switchClose: '关闭',
      switchEmpty: '暂无最近使用的目录',
    }

    const en = {
      nav: 'Books',
      frameTitle: 'Reader',
      sourceTitle: 'Choose content folder',
      sourceConfigTitle: 'Content folder',
      sourceDesc: 'The reader kernel ships with the plugin; book content is read live from an external folder. Choose the folder containing data/library.json (legacy reader/data/library.json is also accepted) and the book directories.',
      sourceFieldLabel: 'Content folder path',
      sourcePlaceholder: '/path/to/content-dir',
      sourceChoose: 'Choose folder…',
      sourceApply: 'Save & open',
      sourceSave: 'Save',
      sourceWorking: 'Working…',
      sourceHint: 'You can also change this later in Plugins → Books.',
      sourceLoading: 'Checking content folder…',
      sourceCurrent: 'Using: ',
      sourceRecent: 'Recent',
      sourceUnconfigured: 'No content folder selected yet.',
      sourceInvalidPrefix: 'Folder unavailable: ',
      sourceLoadError: 'Could not read books configuration: ',
      sourceReasonEmpty: 'No content folder selected yet.',
      sourceReasonNotFound: 'Folder not found.',
      sourceReasonMissingReader: 'Folder unavailable.',
      sourceReasonMissingLibrary: 'data/library.json (or legacy reader/data/library.json) was not found; choose the content folder.',
      sourceReasonInvalidLibrary: 'The library.json in this folder is invalid or missing required fields.',
      sourceReasonInvalid: 'This folder is not a usable content folder.',
      sourcePickFailed: 'Could not open the folder picker: ',
      sourcePickUnavailable: 'This host does not support folder picking; type the path manually.',
      sourceUnavailable: 'Host configuration service is not ready yet; try again shortly.',
      sourceRejected: 'The host rejected the library folder change.',
      sourceNotApplied: 'The setting was saved but not applied yet; try again shortly.',
      sourceSaveFailed: 'Could not save the library folder: ',
      refresh: 'Refresh',
      refreshTitle: 'Reload the reader with the current library',
      switchShort: 'Folder',
      switchTitle: 'Switch content folder',
      switchApply: 'Save & switch',
      switchClose: 'Close',
      switchEmpty: 'No recent folders yet',
    }

    const messages = { zh, en }

    const CSS = `
.dbr-placeholder {
  flex: 1 1 auto;
  width: 100%;
  min-width: 0;
  min-height: 0;
}
.dbr-viewport {
  overflow: hidden;
  background: var(--dsw-alias-bg-base, #ffffff);
}
.dbr-frame {
  display: block;
  width: 100%;
  height: 100%;
  border: 0;
  background: var(--dsw-alias-bg-base, #ffffff);
}
.dbr-source {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  padding: 24px;
  overflow: auto;
  background: var(--dsw-alias-bg-base, #ffffff);
  color: var(--dsw-alias-label-primary, #0f1115);
  font-family: var(--dsw-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif);
}
.dbr-source-card {
  width: min(560px, 100%);
  padding: 24px 24px 22px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, .1));
  border-radius: var(--dsw-radius-lg, 16px);
  background: var(--dsw-specific-sidebar-fill, #f9fafb);
  box-shadow: var(--dsw-shadow-lv2, 0 4px 12px rgba(0, 0, 0, .06));
}
.dbr-source-config {
  width: 100%;
  max-width: 620px;
  color: var(--dsw-alias-label-primary, #0f1115);
  font-family: var(--dsw-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif);
}
.dbr-source-title {
  margin: 0 0 8px;
  font-size: 20px;
  font-weight: 650;
  line-height: 1.35;
  letter-spacing: 0;
}
.dbr-source-config .dbr-source-title {
  font-size: 14px;
  font-weight: 600;
  margin-bottom: 6px;
}
.dbr-source-desc {
  margin: 0 0 16px;
  color: var(--dsw-alias-label-secondary, #61666b);
  font-size: 13px;
  line-height: 1.65;
}
.dbr-source-config .dbr-source-desc {
  font-size: 12px;
  line-height: 1.55;
  margin-bottom: 10px;
}
.dbr-source-status {
  margin: 0 0 12px;
  color: var(--dsw-alias-label-secondary, #61666b);
  font-size: 12px;
  line-height: 1.55;
  word-break: break-all;
}
.dbr-source-status--error {
  color: var(--dsw-alias-state-error-primary, #ec1313);
}
.dbr-source-progress {
  margin: 0;
  color: var(--dsw-alias-label-secondary, #61666b);
  font-size: 13px;
}
.dbr-source-field {
  display: flex;
  gap: 8px;
  align-items: center;
}
.dbr-source-input {
  flex: 1 1 auto;
  min-width: 0;
  height: 38px;
  padding: 0 10px;
  border: 1px solid var(--dsw-alias-border-l4, rgba(0, 0, 0, .16));
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-2, #ffffff);
  color: inherit;
  font: inherit;
  font-size: 13px;
  outline: none;
}
.dbr-source-input:focus-visible {
  border-color: var(--dsw-alias-link, #4176e6);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--dsw-alias-link, #4176e6) 18%, transparent);
}
.dbr-source-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 12px;
}
.dbr-source-btn {
  min-height: 36px;
  padding: 0 12px;
  border: 1px solid var(--dsw-alias-border-l3, rgba(0, 0, 0, .12));
  border-radius: 10px;
  background: transparent;
  color: var(--dsw-alias-label-primary, #0f1115);
  font: inherit;
  font-size: 13px;
  font-weight: 550;
  cursor: pointer;
}
.dbr-source-btn--primary {
  border-color: transparent;
  background: var(--dsw-alias-link, #4176e6);
  color: var(--dsw-alias-label-primary-foreground, #ffffff);
}
.dbr-source-btn:disabled {
  opacity: .55;
  cursor: default;
}
.dbr-source-hint {
  margin: 14px 0 0;
  color: var(--dsw-alias-label-tertiary, #81858c);
  font-size: 11.5px;
  line-height: 1.55;
}
.dbr-source-recent {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin: 0 0 10px;
}
.dbr-source-recent-label {
  color: var(--dsw-alias-label-tertiary, #81858c);
  font-size: 11.5px;
}
.dbr-source-recent-item {
  max-width: 100%;
  height: 24px;
  padding: 0 9px;
  overflow: hidden;
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, .1));
  border-radius: 999px;
  background: color-mix(in srgb, var(--dsw-alias-label-primary, #0f1115) 5%, transparent);
  color: var(--dsw-alias-label-secondary, #61666b);
  font: inherit;
  font-size: 11px;
  line-height: 22px;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
}
.dbr-source-recent-item:hover:not(:disabled) {
  color: var(--dsw-alias-label-primary, #0f1115);
  border-color: var(--dsw-alias-border-l4, rgba(0, 0, 0, .16));
}
.dbr-source-recent-item:disabled {
  opacity: .55;
  cursor: default;
}
.dbr-refresh {
  position: absolute;
  right: 14px;
  bottom: 14px;
  z-index: 2;
  height: 30px;
  padding: 0 12px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, .1));
  border-radius: 999px;
  background: color-mix(in srgb, var(--dsw-specific-sidebar-fill, #f9fafb) 88%, transparent);
  color: var(--dsw-alias-label-secondary, #61666b);
  font-family: var(--dsw-font-family, sans-serif);
  font-size: 11.5px;
  line-height: 28px;
  box-shadow: var(--dsw-shadow-lv1, 0 2px 6px rgba(0, 0, 0, .08));
  -webkit-backdrop-filter: blur(12px);
  backdrop-filter: blur(12px);
  cursor: pointer;
  opacity: .78;
  transition: opacity .15s ease, color .15s ease;
}
.dbr-refresh:hover,
.dbr-refresh:focus-visible {
  color: var(--dsw-alias-label-primary, #0f1115);
  opacity: 1;
}
.dbr-source-toggle {
  position: absolute;
  right: 14px;
  bottom: 52px;
  z-index: 2;
  height: 30px;
  padding: 0 12px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, .1));
  border-radius: 999px;
  background: color-mix(in srgb, var(--dsw-specific-sidebar-fill, #f9fafb) 88%, transparent);
  color: var(--dsw-alias-label-secondary, #61666b);
  font-family: var(--dsw-font-family, sans-serif);
  font-size: 11.5px;
  line-height: 28px;
  box-shadow: var(--dsw-shadow-lv1, 0 2px 6px rgba(0, 0, 0, .08));
  -webkit-backdrop-filter: blur(12px);
  backdrop-filter: blur(12px);
  cursor: pointer;
  opacity: .82;
  transition: opacity .15s ease, color .15s ease;
}
.dbr-source-toggle:hover,
.dbr-source-toggle:focus-visible {
  color: var(--dsw-alias-label-primary, #0f1115);
  opacity: 1;
}
.dbr-switcher {
  position: absolute;
  inset: 0;
  z-index: 4;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: color-mix(in srgb, var(--dsw-alias-bg-base, #ffffff) 58%, transparent);
  -webkit-backdrop-filter: blur(4px);
  backdrop-filter: blur(4px);
}
.dbr-switcher-card {
  width: min(520px, 100%);
  max-height: 100%;
  overflow: auto;
  padding: 16px 18px 14px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, .1));
  border-radius: var(--dsw-radius-panel, 18px);
  background: var(--dsw-alias-bg-layer-2, #ffffff);
  color: var(--dsw-alias-label-primary, #0f1115);
  box-shadow: var(--dsw-shadow-lv3, 0 8px 30px rgba(0, 0, 0, .14));
  font-family: var(--dsw-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif);
}
.dbr-switcher-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 6px;
}
.dbr-switcher-title {
  margin: 0;
  font-size: 16px;
  font-weight: 650;
  line-height: 1.4;
}
.dbr-switcher-close {
  flex: 0 0 auto;
  width: 30px;
  height: 30px;
  border-radius: 50%;
  color: var(--dsw-alias-label-secondary, #61666b);
  font-size: 20px;
  line-height: 1;
  cursor: pointer;
}
.dbr-switcher-close:hover,
.dbr-switcher-close:focus-visible {
  background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, .06));
  color: var(--dsw-alias-label-primary, #0f1115);
}
.dbr-switcher-current {
  margin: 0 0 10px;
  color: var(--dsw-alias-label-secondary, #61666b);
  font-size: 12px;
  line-height: 1.55;
  word-break: break-all;
}
.dbr-switcher-recent {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin: 0 0 12px;
}
.dbr-switcher-label {
  color: var(--dsw-alias-label-tertiary, #81858c);
  font-size: 11.5px;
}
.dbr-switcher-empty {
  color: var(--dsw-alias-label-tertiary, #81858c);
  font-size: 11.5px;
}
.dbr-source-recent-item.is-current {
  border-color: var(--dsw-alias-border-selected, var(--dsw-alias-link, #4176e6));
  color: var(--dsw-alias-link, #4176e6);
  font-weight: 600;
}
.dbr-switcher .dbr-source-status {
  margin: 10px 0 0;
}
`

    function injectStyleOnce() {
      if (typeof document === 'undefined') return
      const query = 'style[data-plugin-css=' + JSON.stringify(CSS_ID) + ']'
      if (document.querySelector(query) !== null) return
      const tag = document.createElement('style')
      tag.dataset.plugin = '@wenxpro/dsh-books-reader-client'
      tag.dataset.pluginCss = CSS_ID
      tag.textContent = CSS
      document.head.appendChild(tag)
    }

    function makeTranslator(locale) {
      const dict = locale === 'en' ? en : zh
      return function translate(key) {
        if (dict[key] != null) return dict[key]
        if (zh[key] != null) return zh[key]
        return key
      }
    }

    /** 主区占位矩形 → 覆盖层 iframe 的小型可订阅 store。 */
    function createViewportStore() {
      let state = { left: 0, top: 0, width: 0, height: 0 }
      const listeners = new Set()
      return {
        get() { return state },
        set(next) {
          state = next
          for (const fn of Array.from(listeners)) {
            try { fn() } catch { /* ignore listener errors */ }
          }
        },
        subscribe(fn) {
          listeners.add(fn)
          return () => { listeners.delete(fn) }
        },
      }
    }

    function sameRect(a, b) {
      return a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height
    }

    function reasonKey(reason) {
      switch (reason) {
        case 'empty': return 'sourceReasonEmpty'
        case 'not-found': return 'sourceReasonNotFound'
        case 'missing-reader': return 'sourceReasonMissingReader'
        case 'missing-library': return 'sourceReasonMissingLibrary'
        case 'invalid-library': return 'sourceReasonInvalidLibrary'
        default: return 'sourceReasonInvalid'
      }
    }

    function errorKey(error) {
      const code = error && error.code
      switch (code) {
        case 'empty': return 'sourceReasonEmpty'
        case 'not-found': return 'sourceReasonNotFound'
        case 'missing-reader': return 'sourceReasonMissingReader'
        case 'missing-library': return 'sourceReasonMissingLibrary'
        case 'invalid-library': return 'sourceReasonInvalidLibrary'
        case 'picker-unavailable': return 'sourcePickUnavailable'
        case 'config-unavailable': return 'sourceUnavailable'
        case 'rejected': return 'sourceRejected'
        case 'not-applied': return 'sourceNotApplied'
        default: return 'sourceSaveFailed'
      }
    }

    function sourceErrorMessage(error, tr) {
      const key = errorKey(error)
      if (key === 'sourceSaveFailed' || key === 'sourcePickFailed') {
        const detail = error && error.message ? String(error.message) : String(error || '')
        return tr(key) + detail
      }
      return tr(key)
    }

    /**
     * 外部书库目录 store：状态查询、候选目录校验、通过 DSH configForms 写入配置、
     * 目录选择器绑定。真实宿主中由 apply 注入服务；单元测试可注入假 fetch/timer。
     */
    function createSourceStore(deps) {
      const options = deps || {}
      const fetchImpl = options.fetch || (typeof fetch === 'function' ? fetch.bind(globalThis) : null)
      const setTimeoutImpl = options.setTimeout || ((fn, ms) => setTimeout(fn, ms))
      const storage = options.storage || (typeof window !== 'undefined' && window.localStorage ? window.localStorage : null)
      let state = { loading: true, error: '', info: null, revision: 0 }
      const listeners = new Set()
      let configForm = null
      let picker = null
      let started = false

      function notify() {
        for (const fn of Array.from(listeners)) {
          try { fn() } catch { /* ignore listener errors */ }
        }
      }
      function update(next) {
        state = next
        notify()
      }
      function readRecent() {
        if (!storage) return []
        try {
          const parsed = JSON.parse(storage.getItem(RECENT_KEY) || '[]')
          if (!Array.isArray(parsed)) return []
          return parsed
            .filter((item) => typeof item === 'string' && item.trim())
            .slice(0, RECENT_MAX)
        } catch {
          return []
        }
      }
      function rememberRecent(dir) {
        if (!storage || typeof dir !== 'string' || !dir.trim()) return
        const next = [dir, ...readRecent().filter((item) => item !== dir)].slice(0, RECENT_MAX)
        try {
          storage.setItem(RECENT_KEY, JSON.stringify(next))
        } catch { /* ignore quota / privacy mode */ }
      }
      async function requestStatus(path) {
        if (!fetchImpl) throw new Error('fetch unavailable')
        let url = STATUS_URL
        if (path !== undefined && path !== null) url += '?path=' + encodeURIComponent(String(path))
        const res = await fetchImpl(url, { cache: 'no-store', headers: { accept: 'application/json' } })
        if (!res || !res.ok) throw new Error('HTTP ' + (res ? res.status : 'error'))
        return await res.json()
      }
      async function refresh(refreshOptions) {
        const bump = !!(refreshOptions && refreshOptions.bumpRevision)
        try {
          const info = await requestStatus()
          if (info && info.valid && info.booksDir) rememberRecent(info.booksDir)
          update({ loading: false, error: '', info, revision: state.revision + (bump ? 1 : 0) })
          return info
        } catch (err) {
          update({ ...state, loading: false, error: String(err && err.message ? err.message : err) })
          return null
        }
      }
      function ensure() {
        if (started && !state.error) return
        started = true
        void refresh()
      }
      function bindConfigForm(form) {
        configForm = form && typeof form.set === 'function' ? form : null
      }
      function bindPicker(fn) {
        picker = typeof fn === 'function' ? fn : null
      }
      async function pickDirectory() {
        if (!picker) {
          const err = new Error('picker unavailable')
          err.code = 'picker-unavailable'
          throw err
        }
        return await picker()
      }
      async function validateBooksDir(input) {
        const raw = String(input == null ? '' : input).trim()
        if (!raw) {
          const err = new Error('empty')
          err.code = 'empty'
          throw err
        }
        const info = await requestStatus(raw)
        if (!info || !info.valid) {
          const err = new Error((info && info.reason) || 'invalid')
          err.code = (info && info.reason) || 'invalid'
          err.info = info
          throw err
        }
        return info
      }
      async function applyBooksDir(input) {
        const info = await validateBooksDir(input)
        if (!configForm) {
          const err = new Error('config unavailable')
          err.code = 'config-unavailable'
          throw err
        }
        let accepted = false
        try {
          accepted = await configForm.set('booksDir', info.booksDir)
        } catch (err) {
          const wrapped = new Error(err && err.message ? err.message : String(err))
          wrapped.code = 'save-failed'
          throw wrapped
        }
        if (!accepted) {
          const err = new Error('rejected')
          err.code = 'rejected'
          throw err
        }
        // volatile 配置写入后等宿主把新值同步到插件 Config，再刷新状态并重载 iframe。
        for (let i = 0; i < 20; i++) {
          try {
            const current = await requestStatus()
            if (current && current.valid && current.booksDir === info.booksDir) {
              rememberRecent(current.booksDir)
              update({ loading: false, error: '', info: current, revision: state.revision + 1 })
              return current
            }
          } catch { /* retry until timeout */ }
          await new Promise((resolve) => setTimeoutImpl(resolve, 120))
        }
        const err = new Error('not applied')
        err.code = 'not-applied'
        throw err
      }
      return {
        get() { return state },
        subscribe(fn) {
          listeners.add(fn)
          return () => { listeners.delete(fn) }
        },
        ensure,
        refresh,
        validateBooksDir,
        applyBooksDir,
        pickDirectory,
        getRecent: readRecent,
        rememberRecent,
        bindConfigForm,
        bindPicker,
        /** 测试用：直接写入状态。 */
        setState(next) { update({ ...state, ...next }) },
      }
    }

    function useSourceState(source) {
      const [state, setState] = React.useState(() => (source ? source.get() : { loading: false, error: '', info: null, revision: 0 }))
      React.useEffect(() => {
        if (!source) return undefined
        if (typeof source.ensure === 'function') source.ensure()
        if (typeof source.subscribe !== 'function') return undefined
        return source.subscribe(() => setState(source.get()))
      }, [source])
      return state
    }

    /** 书库目录选择/状态面板（未配置引导与插件配置页共用）。 */
    function SourcePanel({ source, state, t, compact }) {
      const tr = typeof t === 'function' ? t : makeTranslator('zh')
      const info = state && state.info
      const [draft, setDraft] = React.useState(() => (info && info.booksDir) || '')
      const [busy, setBusy] = React.useState(false)
      const [message, setMessage] = React.useState('')
      const alive = React.useRef(true)

      React.useEffect(() => () => { alive.current = false }, [])
      React.useEffect(() => {
        if (info && info.booksDir) setDraft(info.booksDir)
      }, [info && info.booksDir])

      let statusText = ''
      let statusError = false
      if (info && info.valid) {
        statusText = tr('sourceCurrent') + info.booksDir
      } else if (info && info.configured) {
        statusText = tr('sourceInvalidPrefix') + tr(reasonKey(info.reason))
        statusError = true
      } else if (!state || !state.loading) {
        statusText = tr('sourceUnconfigured')
      }
      if (state && state.error) {
        statusText = tr('sourceLoadError') + state.error
        statusError = true
      }
      if (message) {
        statusText = message
        statusError = true
      }

      const recent = typeof source.getRecent === 'function' ? source.getRecent() : []
      const finish = () => { if (alive.current) setBusy(false) }
      const runApply = (value) => {
        if (busy) return
        setBusy(true)
        setMessage('')
        Promise.resolve()
          .then(() => source.applyBooksDir(value))
          .then(() => { finish() })
          .catch((err) => {
            if (!alive.current) return
            setBusy(false)
            setMessage(sourceErrorMessage(err, tr))
          })
      }
      const onChoose = () => {
        if (busy) return
        setBusy(true)
        setMessage('')
        Promise.resolve()
          .then(() => source.pickDirectory())
          .then((picked) => {
            if (!alive.current) return undefined
            if (picked === null || picked === undefined || picked === '') {
              setBusy(false)
              return undefined
            }
            setDraft(String(picked))
            return source.applyBooksDir(picked).then(() => {
              finish()
            }).catch((err) => {
              if (!alive.current) return
              setBusy(false)
              setMessage(sourceErrorMessage(err, tr))
            })
          })
          .catch((err) => {
            if (!alive.current) return
            setBusy(false)
            if (err && err.code === 'picker-unavailable') setMessage(tr('sourcePickUnavailable'))
            else setMessage(tr('sourcePickFailed') + (err && err.message ? err.message : String(err || '')))
          })
      }

      const children = [
        h('h3', { className: 'dbr-source-title', key: 'title' }, tr(compact ? 'sourceConfigTitle' : 'sourceTitle')),
        h('p', { className: 'dbr-source-desc', key: 'desc' }, tr('sourceDesc')),
        statusText
          ? h('p', {
              className: 'dbr-source-status' + (statusError ? ' dbr-source-status--error' : ''),
              role: 'status',
              key: 'status',
            }, statusText)
          : null,
        recent.length
          ? h('div', { className: 'dbr-source-recent', key: 'recent' },
              h('span', { className: 'dbr-source-recent-label' }, tr('sourceRecent')),
              ...recent.map((dir) => h('button', {
                type: 'button',
                className: 'dbr-source-recent-item',
                key: 'recent:' + dir,
                title: dir,
                disabled: busy,
                onClick: () => {
                  if (busy) return
                  setDraft(dir)
                  runApply(dir)
                },
              }, dir)),
            )
          : null,
        h('div', { className: 'dbr-source-field', key: 'field' },
          h('input', {
            className: 'dbr-source-input',
            type: 'text',
            value: draft,
            placeholder: tr('sourcePlaceholder'),
            'aria-label': tr('sourceFieldLabel'),
            disabled: busy,
            spellCheck: false,
            autoComplete: 'off',
            onChange: (event) => { setDraft(event && event.target ? event.target.value : '') },
            onKeyDown: (event) => {
              if (event && event.key === 'Enter') {
                if (typeof event.preventDefault === 'function') event.preventDefault()
                runApply(draft)
              }
            },
          }),
        ),
        h('div', { className: 'dbr-source-actions', key: 'actions' },
          h('button', {
            type: 'button',
            className: 'dbr-source-btn',
            disabled: busy,
            onClick: onChoose,
          }, busy ? tr('sourceWorking') : tr('sourceChoose')),
          h('button', {
            type: 'button',
            className: 'dbr-source-btn dbr-source-btn--primary',
            disabled: busy || !String(draft || '').trim(),
            onClick: () => runApply(draft),
          }, compact ? tr('sourceSave') : tr('sourceApply')),
        ),
        compact ? null : h('p', { className: 'dbr-source-hint', key: 'hint' }, tr('sourceHint')),
      ]
      if (compact) return h('div', { className: 'dbr-source-config' }, children)
      return h('div', { className: 'dbr-source' }, h('div', { className: 'dbr-source-card' }, children))
    }

    /** DSH 插件配置页里的「书库目录」配置组件（plugins.row.config 槽位）。 */
    function BooksSourceConfig({ source, t }) {
      const tr = typeof t === 'function' ? t : makeTranslator('zh')
      const state = useSourceState(source)
      if (!source) return null
      return h(SourcePanel, { source, state, t: tr, compact: true })
    }

    function BooksIcon({ size = 18 }) {
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.6,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
        },
        h('path', { d: 'M4 5.2A2.2 2.2 0 0 1 6.2 3H11v16.8H6.2A2.2 2.2 0 0 0 4 22V5.2Z' }),
        h('path', { d: 'M20 5.2A2.2 2.2 0 0 0 17.8 3H13v16.8h4.8A2.2 2.2 0 0 1 20 22V5.2Z' }),
        h('path', { d: 'M7.2 7.2h1.6M7.2 10.4h1.6M15.2 7.2h1.6M15.2 10.4h1.6' }),
      )
    }

    /**
     * 主区 keyed 槽位（books-reader）的占位组件。
     * 只负责测量真实主区位置，把矩形同步给常驻的 iframe 视口。
     */
    function PanelPlaceholder({ viewport }) {
      const ref = React.useRef(null)

      React.useLayoutEffect(() => {
        const node = ref.current
        if (!node || typeof window === 'undefined') return undefined
        let raf = 0
        let last = viewport.get()
        const measure = () => {
          if (!node.isConnected) return
          const rect = node.getBoundingClientRect()
          const next = { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
          if (sameRect(last, next)) return
          last = next
          viewport.set(next)
        }
        const schedule = () => {
          if (raf) return
          raf = requestAnimationFrame(() => {
            raf = 0
            measure()
          })
        }
        measure()
        const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null
        if (observer) observer.observe(node)
        window.addEventListener('resize', schedule)
        // 布局变化有时不改变占位盒子尺寸（例如侧栏拖拽、停靠切换），定时兜底测量。
        const timer = setInterval(measure, 1000)
        return () => {
          if (raf) cancelAnimationFrame(raf)
          if (observer) observer.disconnect()
          window.removeEventListener('resize', schedule)
          clearInterval(timer)
        }
      }, [viewport])

      return h('div', { className: 'dbr-placeholder', ref, 'aria-hidden': 'true' })
    }

    /** 通过 books-reader-host/1 协议通知 iframe 内的 reader-core 重载（保留当前章节 hash）。 */
    function refreshReaderFrame(frame) {
      const target = frame && frame.contentWindow
      if (!target || typeof target.postMessage !== 'function') return false
      const origin = (typeof window !== 'undefined' && window.location && window.location.origin) || ''
      if (!origin) return false
      try {
        target.postMessage({
          source: HOST_PROTOCOL.source,
          type: HOST_PROTOCOL.refreshType,
          contract: HOST_PROTOCOL.contract,
          version: HOST_PROTOCOL.version,
        }, origin)
        return true
      } catch {
        return false
      }
    }

    /**
     * shell.overlay 里的常驻阅读器视口。
     * 仅在主区选中 books-reader 时显示；隐藏时保持 iframe 挂载，朗读/阅读状态不丢。
     * 外部内容目录未配置/无效时，在原位置显示目录选择引导。
     */
    /**
     * 正常书架页上的「内容目录」切换面板：
     * 展示当前目录、最近使用的目录（来自 source store 的 localStorage 列表）、
     * 原生目录选择与手动路径输入；切换成功后由 source.applyBooksDir 写入 DSH 配置并递增 revision。
     */
    function SourceSwitcher({ source, state, t, onClose }) {
      const tr = typeof t === 'function' ? t : makeTranslator('zh')
      const info = state && state.info
      const currentDir = (info && info.booksDir) || ''
      const [draft, setDraft] = React.useState(() => currentDir)
      const [busy, setBusy] = React.useState(false)
      const [message, setMessage] = React.useState('')
      const alive = React.useRef(true)

      React.useEffect(() => () => { alive.current = false }, [])
      React.useEffect(() => { if (currentDir) setDraft(currentDir) }, [currentDir])

      const recent = (typeof source.getRecent === 'function' ? source.getRecent() : [])
      const finish = () => { if (alive.current) setBusy(false) }
      const close = () => { if (typeof onClose === 'function') onClose() }

      const runApply = (value) => {
        if (busy) return
        setBusy(true)
        setMessage('')
        Promise.resolve()
          .then(() => source.applyBooksDir(value))
          .then(() => { if (!alive.current) return; finish(); close() })
          .catch((err) => {
            if (!alive.current) return
            setBusy(false)
            setMessage(sourceErrorMessage(err, tr))
          })
      }

      const onChoose = () => {
        if (busy) return
        setBusy(true)
        setMessage('')
        Promise.resolve()
          .then(() => source.pickDirectory())
          .then((picked) => {
            if (!alive.current) return undefined
            if (picked === null || picked === undefined || picked === '') {
              setBusy(false)
              return undefined
            }
            setDraft(String(picked))
            return source.applyBooksDir(picked).then(() => {
              if (!alive.current) return
              finish()
              close()
            }).catch((err) => {
              if (!alive.current) return
              setBusy(false)
              setMessage(sourceErrorMessage(err, tr))
            })
          })
          .catch((err) => {
            if (!alive.current) return
            setBusy(false)
            if (err && err.code === 'picker-unavailable') setMessage(tr('sourcePickUnavailable'))
            else setMessage(tr('sourcePickFailed') + (err && err.message ? err.message : String(err || '')))
          })
      }

      const recentNodes = recent.length
        ? recent.map((dir) => {
            const active = dir === currentDir
            return h('button', {
              type: 'button',
              className: 'dbr-source-recent-item' + (active ? ' is-current' : ''),
              key: 'switch-recent:' + dir,
              title: dir,
              disabled: busy,
              'aria-current': active ? 'true' : 'false',
              onClick: () => {
                if (busy) return
                if (active) { close(); return }
                setDraft(dir)
                runApply(dir)
              },
            }, dir)
          })
        : [h('span', { className: 'dbr-switcher-empty', key: 'switch-empty' }, tr('switchEmpty'))]

      return h('div', {
        className: 'dbr-switcher',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': tr('switchTitle'),
        onClick: (event) => { if (event.target === event.currentTarget) close() },
      },
        h('div', { className: 'dbr-switcher-card' },
          h('div', { className: 'dbr-switcher-head' },
            h('h3', { className: 'dbr-switcher-title' }, tr('switchTitle')),
            h('button', {
              type: 'button',
              className: 'dbr-switcher-close',
              'aria-label': tr('switchClose'),
              title: tr('switchClose'),
              disabled: busy,
              onClick: close,
            }, '×'),
          ),
          currentDir
            ? h('p', { className: 'dbr-switcher-current', title: currentDir }, tr('sourceCurrent') + currentDir)
            : null,
          h('div', { className: 'dbr-switcher-recent' },
            h('span', { className: 'dbr-switcher-label' }, tr('sourceRecent')),
            ...recentNodes,
          ),
          h('div', { className: 'dbr-source-field' },
            h('input', {
              className: 'dbr-source-input',
              type: 'text',
              value: draft,
              placeholder: tr('sourcePlaceholder'),
              'aria-label': tr('sourceFieldLabel'),
              disabled: busy,
              spellCheck: false,
              autoComplete: 'off',
              onChange: (event) => setDraft(event && event.target ? event.target.value : ''),
              onKeyDown: (event) => {
                if (event && event.key === 'Enter') {
                  if (typeof event.preventDefault === 'function') event.preventDefault()
                  runApply(draft)
                }
              },
            }),
          ),
          h('div', { className: 'dbr-source-actions' },
            h('button', {
              type: 'button',
              className: 'dbr-source-btn',
              disabled: busy,
              onClick: onChoose,
            }, busy ? tr('sourceWorking') : tr('sourceChoose')),
            h('button', {
              type: 'button',
              className: 'dbr-source-btn dbr-source-btn--primary',
              disabled: busy || !String(draft || '').trim(),
              onClick: () => runApply(draft),
            }, busy ? tr('sourceWorking') : tr('switchApply')),
          ),
          message
            ? h('p', { className: 'dbr-source-status dbr-source-status--error', role: 'status' }, message)
            : null,
        ),
      )
    }

    function BooksViewport({ viewport, source, t, usePanelInfo }) {
      const [rect, setRect] = React.useState(() => viewport.get())
      const [switcherOpen, setSwitcherOpen] = React.useState(false)
      const frameRef = React.useRef(null)
      React.useEffect(() => viewport.subscribe(() => setRect(viewport.get())), [viewport])
      const sourceState = useSourceState(source)
      const revision = (sourceState && sourceState.revision) || 0
      // 切换/保存内容目录后 revision 递增，iframe 以带版本参数的地址重新加载。
      const query = revision > 0 ? '?v=' + revision : ''
      const active = typeof usePanelInfo === 'function'
        ? usePanelInfo((info) => info != null && info.activePanelId === PANEL_ID)
        : true
      const tr = typeof t === 'function' ? t : makeTranslator('zh')
      const visible = active && rect.width > 1 && rect.height > 1
      const style = {
        position: 'fixed',
        zIndex: OVERLAY_Z_INDEX,
        display: visible ? 'block' : 'none',
        left: rect.left + 'px',
        top: rect.top + 'px',
        width: rect.width + 'px',
        height: rect.height + 'px',
        pointerEvents: visible ? 'auto' : 'none',
        background: 'var(--dsw-alias-bg-base, #ffffff)',
      }

      let content
      if (!source) {
        content = h('iframe', {
          className: 'dbr-frame',
          src: READER_URL,
          title: tr('frameTitle'),
          allow: 'autoplay; fullscreen; clipboard-write',
        })
      } else if (sourceState && sourceState.loading && !sourceState.info) {
        content = h('div', { className: 'dbr-source' },
          h('p', { className: 'dbr-source-progress' }, tr('sourceLoading')))
      } else if (sourceState && sourceState.info && sourceState.info.valid) {
        content = h('iframe', {
          ref: frameRef,
          className: 'dbr-frame',
          src: READER_URL + query,
          title: tr('frameTitle'),
          allow: 'autoplay; fullscreen; clipboard-write',
        })
      } else {
        content = h(SourcePanel, { source, state: sourceState, t: tr, compact: false })
      }

      const children = [content]
      if (source && visible && sourceState && sourceState.info && sourceState.info.valid) {
        children.push(h('button', {
          type: 'button',
          className: 'dbr-refresh',
          title: tr('refreshTitle'),
          'aria-label': tr('refreshTitle'),
          onClick: () => {
            // 通过宿主协议通知阅读器重载；重载保留当前阅读位置（章节 hash）。
            refreshReaderFrame(frameRef.current)
          },
        }, tr('refresh')))
        children.push(h('button', {
          type: 'button',
          className: 'dbr-source-toggle',
          title: tr('switchTitle'),
          'aria-label': tr('switchTitle'),
          'aria-expanded': switcherOpen ? 'true' : 'false',
          onClick: () => setSwitcherOpen((open) => !open),
        }, tr('switchShort')))
        if (switcherOpen) {
          children.push(h(SourceSwitcher, {
            source,
            state: sourceState,
            t: tr,
            onClose: () => setSwitcherOpen(false),
          }))
        }
      }

      return h(
        'div',
        { className: 'dbr-viewport', style, 'data-books-reader-panel': PANEL_ID },
        ...children,
      )
    }

    const inject = ['slots', 'locale']

    function apply(ctx) {
      injectStyleOnce()
      const t = ctx.locale.bind(NS)
      ctx.effect(() => ctx.locale.register(NS, messages), 'books-reader-client: dictionaries')

      const viewport = createViewportStore()
      const source = createSourceStore()

      // 可选宿主服务：目录选择器（uiWorkspace.pickDirectory）与配置表单（configForms）。
      if (typeof ctx.inject === 'function') {
        ctx.inject(['configForms'], (scope) => {
          const bind = () => {
            const forms = scope.configForms
            if (forms && typeof forms.get === 'function') source.bindConfigForm(forms.get('books-reader'))
            return () => { source.bindConfigForm(null) }
          }
          if (typeof scope.effect === 'function') scope.effect(bind, 'books-reader-client: config form binding')
          else bind()
        })
        ctx.inject(['uiWorkspace'], (scope) => {
          const bind = () => {
            const workspace = scope.uiWorkspace
            if (workspace && typeof workspace.pickDirectory === 'function') {
              source.bindPicker(() => workspace.pickDirectory())
            }
            return () => { source.bindPicker(null) }
          }
          if (typeof scope.effect === 'function') scope.effect(bind, 'books-reader-client: directory picker binding')
          else bind()
        })
      }

      ctx.inject(['slots'], (scope) => {
        scope.slots.inject('main', () => scope.slots.register({
          name: 'main',
          key: PANEL_ID,
          inject: () => ({ viewport }),
        }, PanelPlaceholder))

        scope.slots.inject('sidebar.panellist', () => scope.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 36,
          label: () => t('nav'),
          locale: NS,
        }, BooksIcon))

        scope.slots.inject('shell.overlay', () => scope.slots.register({
          name: 'shell.overlay',
          id: 'books-reader.viewport',
          locale: NS,
          inject: () => ({ viewport, source }),
        }, BooksViewport))

        scope.slots.inject('plugins.row.config', () => scope.slots.register({
          name: 'plugins.row.config',
          key: CONFIG_SLOT_KEY,
          locale: NS,
          inject: () => ({ source }),
        }, BooksSourceConfig))
      })
    }

    exports.apply = apply
    exports.inject = inject
    exports.messages = messages
    exports.BooksIcon = BooksIcon
    exports.PanelPlaceholder = PanelPlaceholder
    exports.BooksViewport = BooksViewport
    exports.SourceSwitcher = SourceSwitcher
    exports.BooksSourceConfig = BooksSourceConfig
    exports.SourcePanel = SourcePanel
    exports.createViewportStore = createViewportStore
    exports.createSourceStore = createSourceStore
    exports.HOST_PROTOCOL = HOST_PROTOCOL
    exports.refreshReaderFrame = refreshReaderFrame
    return module.exports
  },
})
