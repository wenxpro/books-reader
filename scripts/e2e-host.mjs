#!/usr/bin/env node
/**
 * 真实宿主 E2E 回归（Desktop DSH + CDP）：book-reader monorepo 0.2.0
 *
 * 前置：Desktop DSH 以 `--remote-debugging-port=9333` 启动并安装本仓库打包的
 *       @wenxpro/dsh-books-reader + @wenxpro/dsh-books-reader-client；
 *       profile 的 books-reader.booksDir 指向 fixtures/hongloumeng-mini
 *       （红楼梦卷首 + 一小段红楼梦导读，不引入全部书稿）。
 * 用法：node scripts/e2e-host.mjs [--port 9333]
 *
 * 验证：
 *   1. 同源 iframe 主题桥：reader-core 直接加载 host/dsh-base.css → theme-ios.css →
 *      host/dsh-final.css 与 host/dsh-embed.js，无 dsh-theme.css；书架隐藏 hero/页脚；
 *   2. 阅读页：红楼梦·卷首渲染、跨书关联波浪线（2 条）与解读气泡弹出；
 *      红楼梦导读节选可独立打开；设置抽屉隐藏主题行、音色行内选择；
 *   3. 书页隐藏 PWA 安装/离线入口；
 *   4. 宿主 Light/Dark 实时切换；
 *   5. 刷新按钮通过 books-reader-host/1 postMessage 协议让 iframe 重载（ready 事件到达、
 *      iframe src 不变、章节 hash 保留）。
 * 结束时恢复宿主主题属性与阅读器 localStorage / hash。
 */
import assert from 'node:assert/strict'

const PORT = Number(process.env.CDP_PORT ?? (() => {
  const i = process.argv.indexOf('--port')
  return i >= 0 ? process.argv[i + 1] : 9333
})())
const TIMEOUT = 12000
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function findPage() {
  const pages = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()
  const page = pages.find((p) => p.type === 'page' && String(p.url).includes('dsh-app://'))
  if (!page) throw new Error('找不到 DSH 页面（确认 Desktop DSH 已带 --remote-debugging-port 启动）')
  return page
}

class Cdp {
  constructor(url) {
    this.ws = new WebSocket(url)
    this.id = 0
    this.pending = new Map()
    this.events = []
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data))
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id)
        this.pending.delete(msg.id)
        if (msg.error) reject(new Error(JSON.stringify(msg.error)))
        else resolve(msg.result)
      } else if (msg.method === 'Runtime.exceptionThrown') {
        this.events.push('exception: ' + (msg.params?.exceptionDetails?.exception?.description || msg.params?.exceptionDetails?.text || 'unknown'))
      } else if (msg.method === 'Log.entryAdded' && msg.params?.entry?.level === 'error') {
        const text = msg.params.entry.text || ''
        if (!/127\.0\.0\.1:923[01]\/ingest/.test(text)) this.events.push('log: ' + text)
      }
    })
  }
  open() {
    return new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true })
      this.ws.addEventListener('error', reject, { once: true })
    })
  }
  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++this.id
      this.pending.set(id, { resolve, reject })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }
  close() { this.ws.close() }
}

const page = await findPage()
const cdp = new Cdp(page.webSocketDebuggerUrl)
await cdp.open()
await cdp.send('Runtime.enable')
await cdp.send('Log.enable')

async function rawEval(expression) {
  const res = await cdp.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true,
  })
  if (res.exceptionDetails) {
    throw new Error('页面执行异常：' + (res.exceptionDetails.exception?.description || res.exceptionDetails.text))
  }
  return res.result?.value
}

async function waitFor(label, fn, timeout = TIMEOUT, interval = 180) {
  const started = Date.now()
  let last
  while (Date.now() - started < timeout) {
    try {
      const value = await fn()
      if (value) return value
      last = value
    } catch (err) {
      last = err
    }
    await sleep(interval)
  }
  throw new Error(`等待超时：${label}${last instanceof Error ? '（' + last.message + '）' : last !== undefined ? '（' + JSON.stringify(last) + '）' : ''}`)
}

/** 在主页面上下文访问同源阅读器 iframe；fn 接收 (document, window)。 */
async function inReader(fnSource) {
  return rawEval(`(() => {
    const frame = document.querySelector('.dbr-frame');
    if (!frame) return { ok: false, reason: 'no-frame' };
    const doc = frame.contentDocument;
    if (!doc) return { ok: false, reason: 'no-doc' };
    try {
      return { ok: true, value: (${fnSource})(doc, frame.contentWindow) };
    } catch (err) {
      return { ok: false, reason: String(err && err.stack || err) };
    }
  })()`)
}

async function readerValue(fnSource) {
  const res = await inReader(fnSource)
  if (!res?.ok) throw new Error('阅读器 iframe 不可用：' + (res?.reason || 'unknown'))
  return res.value
}

async function waitReader(label, fnSource, timeout = TIMEOUT) {
  return waitFor(label, async () => {
    const res = await inReader(fnSource)
    return res?.ok ? res.value : null
  }, timeout)
}

function ok(label, detail = '') {
  console.log(`✓ ${label}${detail ? ' — ' + detail : ''}`)
}

// ---------- 打开书房面板 ----------
await waitFor('侧栏「书房」入口', () => rawEval(`(() => {
  const viewport = document.querySelector('.dbr-viewport');
  if (viewport && getComputedStyle(viewport).display !== 'none') return true;
  const btn = [...document.querySelectorAll('button')].find((b) => /书房|Books/.test(b.getAttribute('aria-label') || '') && !/取消固定/.test(b.getAttribute('aria-label') || ''));
  if (!btn) return false;
  btn.click();
  return true;
})()`))

await waitFor('书房 iframe 可见', () => rawEval(`(() => {
  const viewport = document.querySelector('.dbr-viewport');
  const frame = document.querySelector('.dbr-frame');
  if (!viewport || !frame) return false;
  if (getComputedStyle(viewport).display === 'none') return false;
  const doc = frame.contentDocument;
  return !!doc && doc.readyState === 'complete' && !!doc.querySelector('#app');
})()`))

const guideVisible = await rawEval(`!!document.querySelector('.dbr-source') && !document.querySelector('.dbr-frame')`)
if (guideVisible) throw new Error('内容目录尚未配置：请先让 profile 的 books-reader.booksDir 指向 fixtures/hongloumeng-mini 再运行 E2E')

await waitReader('阅读器应用就绪（夹具：红楼梦 + 红楼梦导读）', `(d) => {
  const app = d.querySelector('#app');
  if (!app || app.querySelector('.boot')) return false;
  const cards = [...d.querySelectorAll('.book-card')];
  const titles = cards.map((c) => (c.querySelector('.book-card-title') || {}).textContent || '');
  return cards.length === 2 && titles.some((t) => t.includes('红楼梦')) && titles.some((t) => t.includes('红楼梦导读')) && !!d.querySelector('.shelf-head');
}`)

// ---------- 基线（用于 finally 恢复） ----------
const baseline = {
  hostDark: await rawEval(`document.body.hasAttribute('data-ds-dark-theme')`),
  reader: await readerValue(`(d, w) => ({
    hash: w.location.hash,
    entries: Object.fromEntries(Object.entries(w.localStorage).filter(([key]) => key.startsWith('books-zh:'))),
  })`),
}

let failed = false
try {
  // 先回到书架（面板可能停留在上次打开的阅读页）
  await readerValue(`(d, w) => { if (w.location.hash !== '#/' && w.location.hash !== '') w.location.hash = '#/'; }`)
  await waitReader('书架卡片', `(d) => d.querySelectorAll('.book-card').length === 2 && !!d.querySelector('.shelf-head')`)
  await sleep(350)

  // ---------- 1. 主题桥与书架浅色外观 ----------
  const shelf = await readerValue(`(d) => {
    const root = d.documentElement;
    const card = d.querySelector('.book-card');
    const hero = d.querySelector('.hero');
    const foot = d.querySelector('.site-foot');
    const links = [...d.querySelectorAll('link[rel="stylesheet"]')].map((l) => l.getAttribute('href') || '');
    const scripts = [...d.querySelectorAll('script[src]')].map((s) => s.getAttribute('src') || '');
    return {
      embed: root.hasAttribute('data-dsh-embed'),
      dshTheme: root.getAttribute('data-dsh-theme'),
      iosTheme: root.getAttribute('data-ios-theme'),
      links,
      scripts,
      bodyBg: getComputedStyle(d.body).backgroundColor,
      cardCount: d.querySelectorAll('.book-card').length,
      cardTitles: [...d.querySelectorAll('.book-card-title')].map((el) => el.textContent),
      cardBg: card ? getComputedStyle(card).backgroundColor : null,
      cardRadius: card ? getComputedStyle(card).borderRadius : null,
      heroDisplay: hero ? getComputedStyle(hero).display : 'missing',
      footDisplay: foot ? getComputedStyle(foot).display : 'missing',
      accent: getComputedStyle(root).getPropertyValue('--ios-accent').trim(),
    };
  }`)
  assert.equal(shelf.embed, true, '主题桥应标记 data-dsh-embed')
  assert.ok(['light', 'dark'].includes(shelf.dshTheme), 'data-dsh-theme 应为 light/dark')
  assert.equal(shelf.iosTheme, shelf.dshTheme, 'data-ios-theme 应与宿主明暗同步')
  const linkOrder = ['style.css', 'host/dsh-base.css', 'theme-ios.css', 'host/dsh-final.css'].map((name) => shelf.links.findIndex((href) => href.includes(name)))
  for (const idx of linkOrder) assert.ok(idx >= 0, '缺少样式链接：' + linkOrder)
  assert.ok(linkOrder.every((v, i) => i === 0 || linkOrder[i - 1] < v), '样式顺序应为 style → host/dsh-base → theme-ios → host/dsh-final：' + shelf.links.join(', '))
  assert.ok(!shelf.links.some((href) => href.includes('dsh-theme.css')), '不应再服务端拼装 dsh-theme.css')
  assert.ok(shelf.scripts.some((src) => src.includes('host/dsh-embed.js')), '应加载 reader-core 自带的 host/dsh-embed.js')
  assert.equal(shelf.heroDisplay, 'none', '嵌入时应隐藏宣传 hero')
  assert.equal(shelf.footDisplay, 'none', '嵌入时应隐藏仓库页脚')
  assert.equal(shelf.cardCount, 2, '夹具书架应有 2 本书')
  assert.ok(shelf.cardTitles.some((t) => t.includes('红楼梦')) && shelf.cardTitles.some((t) => t.includes('红楼梦导读')))
  assert.equal(shelf.cardRadius, '14px')
  ok('主题桥与书架', `${shelf.cardCount} 本书 · ${shelf.dshTheme} · 卡片 ${shelf.cardBg} · 强调色 ${shelf.accent}`)

  // ---------- 1b. 全文搜索 ----------
  await readerValue(`(d) => { const b = d.querySelector('.shelf-search-btn'); if (!b) throw new Error('no search button'); b.click(); }`)
  await waitReader('搜索面板打开', `(d) => !!d.querySelector('.sheet--search') && !!d.querySelector('ion-modal.show-modal') && !!d.getElementById('search-input') && d.getElementById('sheet-title')?.textContent === '搜索'`)
  await waitReader('搜索索引就绪', `(d) => d.getElementById('search-status')?.textContent === '输入关键词开始搜索'`)
  await readerValue(`(d, w) => {
    const sb = d.getElementById('search-input');
    sb.value = '字字看来皆是血';
    sb.dispatchEvent(new w.CustomEvent('ionInput', { bubbles: true }));
  }`)
  const search = await waitReader('搜索结果', `(d) => {
    const items = d.querySelectorAll('#search-results .search-item');
    if (items.length !== 1) return null;
    return { status: d.getElementById('search-status').textContent, text: items[0].textContent, marks: items[0].querySelectorAll('mark.search-hit').length };
  }`)
  assert.match(search.status, /找到 1 条结果/)
  assert.ok(search.text.includes('红楼梦') && search.text.includes('字字看来皆是血'))
  assert.ok(search.marks >= 1, '命中词应高亮')
  ok('全文搜索', `${search.status} · 命中 ${search.marks} 处高亮`)
  await readerValue(`(d) => { d.querySelector('.sheet--search [data-action="close-sheet"]').click(); }`)
  await waitReader('搜索面板关闭', `(d) => !d.querySelector('.sheet--search') && !d.querySelector('ion-modal.show-modal')`)

  // ---------- 1c. DSH 内容目录切换入口 ----------
  assert.equal(await rawEval(`!!document.querySelector('.dbr-source-toggle') && getComputedStyle(document.querySelector('.dbr-source-toggle')).display !== 'none'`), true, '书架视口应显示内容目录切换入口')
  await rawEval(`document.querySelector('.dbr-source-toggle').click()`)
  const switcherText = await waitFor('内容目录切换面板', () => rawEval(`(() => { const s = document.querySelector('.dbr-switcher'); return s ? s.innerText : null })()`))
  assert.match(switcherText, /切换内容目录/)
  assert.match(switcherText, /hongloumeng-mini/)
  assert.match(switcherText, /保存并切换/)
  await rawEval(`document.querySelector('.dbr-switcher-close').click()`)
  await waitFor('内容目录切换面板关闭', () => rawEval(`!document.querySelector('.dbr-switcher')`))
  ok('内容目录切换入口', '正常书架页可打开切换面板并显示当前目录/最近目录')

  // ---------- 2. 阅读页：红楼梦·卷首 + 跨书关联气泡 ----------
  await readerValue(`(d, w) => { w.location.hash = '#/read/hongloumeng/huijiao/1'; }`)
  await waitReader('卷首正文', `(d) => !!d.querySelector('.chapter-body') && d.querySelector('.chapter-body').textContent.includes('戚蓼生序')`)
  await readerValue(`(d) => {
    const orig = d.querySelector('#app [data-action="set-text-mode"][data-value="original"]');
    if (orig && orig.getAttribute('aria-pressed') !== 'true') orig.click();
  }`)
  await waitReader('卷首原文与关联标记', `(d) => !!d.querySelector('.chapter-body') && d.querySelectorAll('mark.xref').length === 2`)
  await sleep(300)
  const reading = await readerValue(`(d) => {
    const top = d.querySelector('.reader-top');
    const body = d.querySelector('.chapter-body');
    return {
      hash: d.defaultView.location.hash,
      topBg: top ? getComputedStyle(top).backgroundColor : null,
      xrefs: d.querySelectorAll('mark.xref').length,
      bodyColor: body ? getComputedStyle(body).color : null,
      textLen: body ? body.textContent.length : 0,
    };
  }`)
  assert.ok(reading.topBg.startsWith('rgba('), '阅读页顶栏应为毛玻璃半透明背景')
  assert.equal(reading.xrefs, 2, '卷首应渲染 2 处跨书关联标记')
  ok('卷首阅读页', `顶栏 ${reading.topBg} · xref ${reading.xrefs} · 正文 ${reading.textLen} 字`)

  // ---------- 2a. 选区划线 / 笔记 ----------
  const beforeAnnotations = await readerValue(`(d, w) => { const s = JSON.parse(w.localStorage.getItem('books-zh:reader:v1') || '{}'); return Array.isArray(s.annotations) ? s.annotations.length : 0; }`)
  await waitReader('可划线段落', `(d) => { const p = d.querySelector('.chapter-body p[data-p="4"]'); return !!p && p.textContent.includes('中京'); }`)
  await readerValue(`(d) => {
    const p = d.querySelector('.chapter-body p[data-p="4"]');
    const walker = d.createTreeWalker(p, d.defaultView.NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      const i = n.data.indexOf('中京');
      if (i >= 0) {
        const r = d.createRange(); r.setStart(n, i); r.setEnd(n, i + 2);
        const s = d.defaultView.getSelection(); s.removeAllRanges(); s.addRange(r);
        return true;
      }
    }
    return false;
  }`)
  await sleep(350)
  await readerValue(`(d) => { const bar = d.getElementById('selection-bar'); if (!bar || bar.hidden) throw new Error('selection bar not shown'); const btn = bar.querySelector('[data-action="selection-hl"]'); if (btn.disabled) throw new Error('selection-hl disabled'); btn.click(); }`)
  await waitReader('划线渲染', `(d) => { const m = d.querySelector('.chapter-body p[data-p="4"] mark.user-hl'); return !!m && m.textContent === '中京'; }`)
  await readerValue(`(d) => {
    const p = d.querySelector('.chapter-body p[data-p="5"]');
    const walker = d.createTreeWalker(p, d.defaultView.NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      const i = n.data.indexOf('着意于闺中');
      if (i >= 0) {
        const r = d.createRange(); r.setStart(n, i); r.setEnd(n, i + 5);
        const s = d.defaultView.getSelection(); s.removeAllRanges(); s.addRange(r);
        return true;
      }
    }
    return false;
  }`)
  await sleep(350)
  await readerValue(`(d) => { const bar = d.getElementById('selection-bar'); if (!bar || bar.hidden) throw new Error('selection bar not shown'); const btn = bar.querySelector('[data-action="selection-note"]'); if (btn.disabled) throw new Error('selection-note disabled'); btn.click(); }`)
  await waitReader('笔记编辑面板', `(d) => d.getElementById('sheet-title')?.textContent === '写笔记' && !!d.querySelector('.sheet--note') && !!d.getElementById('note-text') && !!d.querySelector('ion-modal.show-modal')`)
  await readerValue(`(d, w) => {
    const ta = d.getElementById('note-text');
    ta.value = 'E2E 笔记';
    ta.dispatchEvent(new w.CustomEvent('ionInput', { bubbles: true }));
  }`)
  await readerValue(`(d) => { d.querySelector('.note-save-btn').click(); }`)
  await waitReader('笔记保存并渲染', `(d) => { const m = d.querySelector('.chapter-body p[data-p="5"] mark.user-hl.has-note'); return !!m && m.textContent === '着意于闺中' && !d.querySelector('.sheet--note') && !d.querySelector('ion-modal.show-modal'); }`)
  const annotationState = await readerValue(`(d, w) => { const s = JSON.parse(w.localStorage.getItem('books-zh:reader:v1') || '{}'); const list = Array.isArray(s.annotations) ? s.annotations : []; return { count: list.length, notes: list.map(a => a.note) }; }`)
  assert.equal(annotationState.count, beforeAnnotations + 2, '应新增 2 条划线/笔记')
  assert.ok(annotationState.notes.includes('E2E 笔记'))
  await readerValue(`(d) => { const m = d.querySelector('.chapter-body p[data-p="5"] mark.user-hl.has-note'); if (!m) throw new Error('no note highlight'); m.click(); }`)
  await waitReader('已划线操作面板', `(d) => d.getElementById('sheet-title')?.textContent === '划线' && !!d.querySelector('.sheet--hl-actions [data-action="hl-edit-note"]') && !!d.querySelector('ion-modal.show-modal')`)
  await readerValue(`(d) => { d.querySelector('.sheet--hl-actions [data-action="hl-edit-note"]').click(); }`)
  const noteSheet = await waitReader('已有笔记面板', `(d) => { const q = d.querySelector('.sheet--note .note-quote'); const ta = d.getElementById('note-text'); return q && ta ? { quote: q.innerText, note: ta.value } : null; }`)
  assert.equal(noteSheet.quote, '着意于闺中')
  assert.equal(noteSheet.note, 'E2E 笔记')
  ok('划线 / 笔记', `新增 2 条 · 点高亮可重开笔记面板`)
  await readerValue(`(d) => { d.querySelector('.sheet--note [data-action="close-sheet"]').click(); }`)
  await waitReader('笔记面板关闭', `(d) => !d.querySelector('.sheet--note') && !d.querySelector('ion-modal.show-modal')`)

  // 点开关联气泡，确认看到一小段导读
  await readerValue(`(d) => { const mark = d.querySelector('mark.xref'); if (!mark) throw new Error('no xref'); mark.click(); }`)
  await waitReader('关联解读气泡', `(d) => { const root = d.getElementById('popover-root'); const pop = d.getElementById('rel-pop'); return !!pop && root && !root.hidden && pop.textContent.length > 0; }`)
  await sleep(250)
  const pop = await readerValue(`(d) => {
    const pop = d.getElementById('rel-pop');
    const slide = pop.querySelector('.rel-slide.is-active') || pop.querySelector('.rel-slide');
    return { title: slide?.querySelector('.rel-slide-title')?.textContent || '', meta: slide?.querySelector('.rel-slide-from')?.textContent || '', text: slide?.querySelector('.rel-slide-text')?.textContent || '' };
  }`)
  assert.match(pop.meta, /红楼梦导读/)
  assert.ok(pop.text.includes('甄士隐'), '气泡应显示红楼梦导读节选正文')
  await readerValue(`(d) => { const btn = d.querySelector('#rel-pop .rel-pop-close'); if (btn) btn.click(); }`)
  await waitReader('气泡关闭', `(d) => { const root = d.getElementById('popover-root'); return !!root && root.hidden; }`)
  ok('关联解读气泡', `${pop.title} · ${pop.meta}`)

  // 导读节选可独立打开
  await readerValue(`(d, w) => { w.location.hash = '#/read/hongloumeng-daodu/main/1'; }`)
  await waitReader('红楼梦导读节选', `(d) => { const body = d.querySelector('.chapter-body'); return !!body && body.textContent.includes('第一回里最容易被当作过场人物的，是甄士隐') && body.textContent.includes('士隐出场时，条件好得几乎不必有故事'); }`)
  const daodu = await readerValue(`(d) => ({ title: d.querySelector('.reader-top-title')?.textContent || '', paras: d.querySelectorAll('.chapter-body p').length })`)
  assert.ok(daodu.paras >= 2)
  ok('红楼梦导读节选', `${daodu.title} · ${daodu.paras} 段`)

  // 回到卷首阅读页做设置/主题/刷新验证
  await readerValue(`(d, w) => { w.location.hash = '#/read/hongloumeng/huijiao/1'; }`)
  await waitReader('返回卷首阅读页', `(d) => !!d.querySelector('.reader-top') && d.querySelector('.chapter-body')?.textContent.includes('戚蓼生序')`)

  // ---------- 2b. 设置抽屉 ----------
  await readerValue(`(d) => { const btn = d.querySelector('.reader-top [data-action="settings"]'); if (!btn) throw new Error('no settings button'); btn.click(); }`)
  await waitReader('设置抽屉打开', `(d) => !!d.querySelector('.sheet--settings') && !!d.querySelector('ion-modal.show-modal')`)
  await sleep(350)
  const settings = await readerValue(`(d) => {
    const sel = d.getElementById('tts-voice');
    const preview = d.getElementById('tts-preview-btn');
    const themeBtn = d.querySelector('[data-action="set-theme"]');
    const themeRow = themeBtn ? themeBtn.closest('.setting-row') : null;
    const sheet = d.querySelector('.sheet--settings');
    const group = d.querySelector('.sheet--settings .settings-group');
    return {
      sheetBg: sheet ? getComputedStyle(sheet).backgroundColor : null,
      group: !!group,
      themeRow: themeRow ? getComputedStyle(themeRow).display : 'missing',
      select: sel ? {
        appearance: getComputedStyle(sel).appearance || getComputedStyle(sel).webkitAppearance,
        direction: getComputedStyle(sel).direction,
        textAlign: getComputedStyle(sel).textAlign,
        bg: getComputedStyle(sel).backgroundColor,
      } : null,
      previewBg: preview ? getComputedStyle(preview).backgroundColor : null,
      settingsRows: d.querySelectorAll('.sheet--settings .setting-row').length,
    };
  }`)
  assert.equal(settings.group, true, '设置抽屉应使用 .settings-group 分组')
  assert.equal(settings.themeRow, 'none', '嵌入时主题选择行应隐藏')
  assert.ok(settings.select, '应有朗读音色选择框')
  assert.equal(settings.select.appearance, 'none', '音色下拉应为自定义行内样式（appearance: none）')
  assert.equal(settings.select.direction, 'rtl', '音色下拉应右对齐图标')
  assert.equal(settings.select.textAlign, 'right')
  assert.ok(settings.settingsRows >= 5)
  ok('设置抽屉', `${settings.settingsRows} 行 · 主题行隐藏 · 音色 appearance=${settings.select.appearance} · sheet ${settings.sheetBg}`)

  // 公共笔记（books-notes 夹具包）：设置里选「精选」-> 正文公共虚线层 -> 面板 -> 抄入我的笔记
  await readerValue(`(d) => { const btn = d.querySelector('.sheet--settings [data-action="set-public-notes"][data-value="curated"]'); if (!btn) throw new Error('no public notes setting'); btn.click(); }`)
  await waitReader('公共笔记设置生效', `(d) => JSON.parse(d.defaultView.localStorage.getItem('books-zh:reader:v1') || '{}').settings?.publicNotes === 'curated'`)
  await readerValue(`(d) => { const btn = d.querySelector('.sheet--settings .sheet-head [data-action="close-sheet"]'); if (btn) btn.click(); }`)
  await waitReader('设置抽屉关闭', `(d) => !d.querySelector('.sheet--settings') && !d.querySelector('ion-modal.show-modal')`)
  await waitReader('卷首出现公共笔记虚线层', `(d) => { const m = d.querySelector('mark.public-hl'); return !!m && m.textContent === '红袖啼痕重' && m.getAttribute('data-by') === '夹具读者'; }`)
  const pubMark = await readerValue(`(d) => { const m = d.querySelector('mark.public-hl'); return { color: m.getAttribute('data-color'), dashed: getComputedStyle(m).borderBottomStyle, bg: getComputedStyle(m).backgroundColor }; }`)
  assert.equal(pubMark.dashed, 'dashed')
  assert.equal(pubMark.bg, 'rgba(0, 0, 0, 0)')
  await readerValue(`(d) => { d.querySelector('mark.public-hl').click(); }`)
  await waitReader('公共笔记面板打开', `(d) => !!d.querySelector('.sheet--public-note') && d.querySelector('.pub-name')?.textContent === '夹具读者'`)
  const pubSheet = await readerValue(`(d) => ({ quote: d.querySelector('.pub-quote')?.textContent || '', note: d.querySelector('.pub-note')?.textContent || '', copy: !!d.querySelector('.sheet--public-note [data-action="copy-public-annotation"]') })`)
  assert.match(pubSheet.quote, /红袖啼痕重/)
  assert.match(pubSheet.note, /开篇批语/)
  assert.equal(pubSheet.copy, true)
  await readerValue(`(d) => { d.querySelector('.sheet--public-note [data-action="copy-public-annotation"]').click(); }`)
  await waitReader('公共笔记抄入我的笔记', `(d) => { const list = JSON.parse(d.defaultView.localStorage.getItem('books-zh:reader:v1') || '{}').annotations || []; const a = list.find((x) => x.exact === '红袖啼痕重'); return !!a && a.note.endsWith('— 夹具读者（公共笔记）') && !!d.querySelector('mark.user-hl'); }`)
  ok('公共笔记（嵌入宿主）', `虚线层 ${pubMark.color} · 面板署名 夹具读者 · 抄入保留出处行`)
  await waitReader('公共笔记面板关闭', `(d) => !d.querySelector('.sheet--public-note')`)

  // ---------- 2c. 书页：隐藏 PWA 离线缓存与安装入口 ----------
  await readerValue(`(d, w) => { w.location.hash = '#/book/hongloumeng'; }`)
  await waitReader('书页渲染', `(d) => !!d.querySelector('.book-page') && d.querySelectorAll('.toc .toc-link, .toc a').length > 0`)
  const pwa = await readerValue(`(d) => {
    const probe = (cls) => {
      const el = d.createElement('div');
      el.className = cls;
      (d.querySelector('.book-page') || d.body).appendChild(el);
      const display = getComputedStyle(el).display;
      el.remove();
      return display;
    };
    return {
      offlineBox: probe('offline-box'),
      offlineHint: probe('offline-hint'),
      install: probe('install-btn'),
    };
  }`)
  assert.equal(pwa.offlineBox, 'none', '嵌入时应隐藏离线缓存卡片')
  assert.equal(pwa.offlineHint, 'none', '嵌入时应隐藏离线提示')
  assert.equal(pwa.install, 'none', '嵌入时应隐藏 PWA 安装按钮')
  ok('PWA 入口隐藏', '离线卡片/提示/安装按钮 display=none')

  await readerValue(`(d, w) => { w.location.hash = '#/read/hongloumeng/huijiao/1'; }`)
  await waitReader('返回卷首阅读页', `(d) => !!d.querySelector('.reader-top') && d.querySelector('.chapter-body')?.textContent.includes('戚蓼生序')`)

  // ---------- 3. 宿主 Light / Dark 实时切换 ----------
  const wantDark = !baseline.hostDark
  await rawEval(`document.body.toggleAttribute('data-ds-dark-theme', ${wantDark})`)
  const expectedTheme = wantDark ? 'dark' : 'light'
  await waitReader('宿主主题同步到 iframe', `(d) => d.documentElement.getAttribute('data-dsh-theme') === '${expectedTheme}' && d.documentElement.getAttribute('data-ios-theme') === '${expectedTheme}'`)
  await sleep(300)
  const themed = await readerValue(`(d) => {
    const root = d.documentElement;
    return {
      theme: root.getAttribute('data-dsh-theme'),
      iosTheme: root.getAttribute('data-ios-theme'),
      bodyBg: getComputedStyle(d.body).backgroundColor,
      accent: getComputedStyle(root).getPropertyValue('--ios-accent').trim(),
    };
  }`)
  assert.equal(themed.theme, expectedTheme)
  assert.equal(themed.iosTheme, expectedTheme)
  if (expectedTheme === 'dark') {
    assert.equal(themed.bodyBg, 'rgb(0, 0, 0)')
    assert.equal(themed.accent, '#0a84ff')
  } else {
    assert.equal(themed.bodyBg, 'rgb(242, 242, 247)')
    assert.equal(themed.accent, '#007aff')
  }
  ok(`宿主 ${expectedTheme} 主题联动`, `body ${themed.bodyBg} · accent ${themed.accent}`)

  await rawEval(`document.body.toggleAttribute('data-ds-dark-theme', ${baseline.hostDark})`)
  await waitReader('宿主主题恢复', `(d) => d.documentElement.getAttribute('data-dsh-theme') === '${baseline.hostDark ? 'dark' : 'light'}'`)

  // ---------- 4. 刷新按钮：books-reader-host/1 postMessage 协议 ----------
  const beforeSrc = await rawEval(`document.querySelector('.dbr-frame')?.getAttribute('src') || ''`)
  const beforeHash = await readerValue(`(d, w) => w.location.hash`)
  await rawEval(`(() => {
    window.__e2eReady = 0;
    window.__e2eReadyListener = (event) => {
      const data = event.data;
      if (data && data.source === 'books-reader' && data.type === 'ready' && data.contract === 'books-reader-host/1') window.__e2eReady += 1;
    };
    window.addEventListener('message', window.__e2eReadyListener);
    return true;
  })()`)
  const clicked = await rawEval(`(() => {
    const btn = document.querySelector('.dbr-refresh');
    if (!btn) return false;
    btn.click();
    return true;
  })()`)
  assert.equal(clicked, true, '应显示刷新按钮')
  await waitFor('阅读器通过宿主协议重载并发送 ready', () => rawEval(`window.__e2eReady >= 1`))
  await waitReader('刷新后卷首重新渲染', `(d) => !!d.querySelector('.chapter-body') && d.querySelector('.chapter-body').textContent.includes('戚蓼生序') && d.querySelectorAll('mark.xref').length === 2`)
  const afterSrc = await rawEval(`document.querySelector('.dbr-frame')?.getAttribute('src') || ''`)
  const afterHash = await readerValue(`(d, w) => w.location.hash`)
  const readyCount = await rawEval(`(() => { window.removeEventListener('message', window.__e2eReadyListener); delete window.__e2eReadyListener; return window.__e2eReady; })()`)
  assert.equal(afterHash, beforeHash, '刷新应保留当前阅读位置（hash）')
  assert.equal(afterSrc, beforeSrc, '刷新应通过 postMessage 由阅读器自身重载，而不是改 iframe src')
  ok('刷新按钮（postMessage 协议）', `ready ×${readyCount} · src 不变 · 保留 ${afterHash}`)

  // 返回书架，保持阅读器停在类似打开面板的初始状态
  await readerValue(`(d, w) => { w.location.hash = '#/'; }`)
  await waitReader('返回书架', `(d) => d.querySelectorAll('.book-card').length === 2`)

  if (cdp.events.length) {
    console.log('宿主事件日志：')
    for (const line of cdp.events.slice(0, 10)) console.log('  - ' + line)
  }
  console.log('\n真实宿主 E2E 全部通过。')
} catch (err) {
  failed = true
  console.error('\n✗ E2E 失败：' + (err && err.stack || err))
  if (cdp.events.length) {
    console.error('宿主事件日志：')
    for (const line of cdp.events.slice(0, 10)) console.error('  - ' + line)
  }
} finally {
  await rawEval(`document.body.toggleAttribute('data-ds-dark-theme', ${baseline.hostDark})`).catch(() => {})
  await rawEval(`(() => { if (window.__e2eReadyListener) { window.removeEventListener('message', window.__e2eReadyListener); delete window.__e2eReadyListener; } return true; })()`).catch(() => {})
  try {
    await rawEval(`(() => {
      const frame = document.querySelector('.dbr-frame');
      if (!frame || !frame.contentDocument) return false;
      const w = frame.contentWindow;
      const baseline = ${JSON.stringify(baseline.reader)};
      for (const key of Object.keys(w.localStorage)) {
        if (key.startsWith('books-zh:') && !(key in baseline.entries)) w.localStorage.removeItem(key);
      }
      for (const [key, value] of Object.entries(baseline.entries)) w.localStorage.setItem(key, value);
      if (w.location.hash !== (baseline.hash || '#/')) w.location.hash = baseline.hash || '#/';
      w.location.reload();
      return true;
    })()`)
    await waitFor('阅读器恢复基线', () => rawEval(`(() => {
      const frame = document.querySelector('.dbr-frame');
      return !!(frame && frame.contentDocument && frame.contentDocument.readyState === 'complete' && frame.contentDocument.querySelector('#app'));
    })()`), 8000, 250)
    const restored = await readerValue(`(d, w) => ({
      hash: w.location.hash,
      entries: Object.fromEntries(Object.entries(w.localStorage).filter(([key]) => key.startsWith('books-zh:'))),
    })`)
    const same = JSON.stringify({ hash: restored.hash || '#/', entries: restored.entries }) === JSON.stringify({ hash: baseline.reader.hash || '#/', entries: baseline.reader.entries })
    console.log(same ? '已恢复宿主主题属性与阅读器状态。' : '注意：阅读器状态恢复后与基线有差异，请检查。')
  } catch (err) {
    console.error('恢复阅读器状态失败：' + (err && err.message || err))
  }
  cdp.close()
}

if (failed) process.exit(1)
