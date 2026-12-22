/**
 * DSH 书房插件（服务端半侧，books-reader monorepo）。
 *
 * 设计：
 *   - 阅读器内核（HTML/CSS/JS/theme-ios.css/DSH 嵌入模式）来自同仓库的
 *     reader-core，构建时打包进本包 lib/reader-core/，在宿主同源 `/books-reader/reader/`
 *     下托管，不再读取外部目录里的 reader 页面，也不再跨仓库同步主题或拼装 dsh-theme.css；
 *   - 外部目录只提供“内容”：data/library.json（兼容旧布局 reader/data/library.json）、
 *     data/relations.json、书稿 Markdown 与书页说明链接；按 host-contract 的清单构建
 *     白名单，只放行清单声明的文件并做 realpath 越界校验；
 *   - `/books-reader/__dsh/status` 供客户端/配置页查询与校验目录；
 *   - `/books` 命令向会话/脚本汇报当前书库书目（`--json` 输出契约 `books-reader/1`）。
 *
 * 宿主契约：见 @wenxpro/books-reader-host-contract（构建时生成到 lib/host-contract.js）。
 */
import Schema from '@deepseek-ai/schemastery'
import { readFileSync, statSync } from 'node:fs'
import { readFile, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  CONTRACT, BOOKS_JSON_CONTRACT, ROUTE_PREFIX, READER_ENTRY, STATUS_ENTRY,
  CONTENT_MANIFEST_CANDIDATES, CONTENT_MANIFEST_URL, CONTENT_RELATIONS_URL, CONTENT_SEARCH_INDEX_URL,
  isSafeContentPath, relationsPathForManifest, searchIndexPathForManifest, validateLibrary, buildContentAllowList,
  publicNotesDirForManifest, publicNotesAllowPaths, validateHostManifest,
} from '../lib/host-contract.js'

export const name = '@wenxpro/dsh-books-reader'

/** 宿主同源 HTTP 路由注册（dsh-host-webserver）与斜杠命令。 */
export const inject = ['webServer', 'commands']

export { CONTRACT, ROUTE_PREFIX, READER_ENTRY, STATUS_ENTRY }

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PKG_ROOT = path.resolve(HERE, '..')
const READER_CORE_ROOT = path.join(PKG_ROOT, 'lib', 'reader-core')
const READER_CORE_MANIFEST_FILE = path.join(READER_CORE_ROOT, 'host-manifest.json')

function readReaderCoreManifest() {
  let manifest
  try {
    manifest = JSON.parse(readFileSync(READER_CORE_MANIFEST_FILE, 'utf8'))
  } catch (err) {
    throw new Error('缺少 reader-core 运行时（请先运行 node scripts/sync-core.mjs）：' + (err && err.message ? err.message : err))
  }
  const errors = validateHostManifest(manifest)
  if (errors.length) throw new Error('reader-core host-manifest.json 不符合宿主契约：' + errors.join('；'))
  return manifest
}

const READER_CORE = readReaderCoreManifest()

export const READER_CORE_INFO = Object.freeze({
  package: READER_CORE.package,
  version: READER_CORE.version,
  contract: READER_CORE.contract,
})

export const Config = Schema.object({
  enabled: Schema.boolean().default(true).description('总开关：关闭后不注册路由与命令'),
  booksDir: Schema.string()
    .default('')
    .volatile()
    .description('内容目录（含 data/library.json 及书稿目录；旧布局 reader/data/library.json 亦可；在「书房」面板或「插件 → 书房」配置中选择）'),
})

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
}

function unwrap(value) {
  return value != null && typeof value === 'object' && typeof value.get === 'function'
    ? value.get()
    : value
}

function readConfig(config) {
  const dir = unwrap(config?.booksDir)
  return {
    enabled: unwrap(config?.enabled) !== false,
    booksDir: typeof dir === 'string' ? dir.trim() : '',
  }
}

/** 展开 ~ 并转为绝对路径；空串返回 ''。 */
export function normalizeBooksDir(input) {
  const raw = typeof input === 'string' ? input.trim() : ''
  if (!raw) return ''
  const expanded = raw === '~'
    ? homedir()
    : (raw.startsWith('~/') || raw.startsWith('~\\') ? path.join(homedir(), raw.slice(2)) : raw)
  return path.resolve(expanded)
}

// ---------- 清单读取与缓存（按 mtime + size 失效） ----------

const manifestCache = new Map()

function loadManifestFile(file) {
  let info
  try {
    info = statSync(file)
  } catch {
    return { exists: false }
  }
  if (!info.isFile()) return { exists: false }
  const cached = manifestCache.get(file)
  if (cached && cached.mtimeMs === info.mtimeMs && cached.size === info.size) return cached
  let entry
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'))
    const errors = validateLibrary(data)
    entry = {
      exists: true,
      ok: errors.length === 0,
      data: errors.length === 0 ? data : null,
      errors,
      mtimeMs: info.mtimeMs,
      size: info.size,
    }
  } catch (err) {
    entry = {
      exists: true,
      ok: false,
      data: null,
      errors: ['JSON 解析失败：' + (err && err.message ? err.message : String(err))],
      mtimeMs: info.mtimeMs,
      size: info.size,
    }
  }
  manifestCache.set(file, entry)
  return entry
}

/** 依次查找 data/library.json（新布局）与 reader/data/library.json（兼容旧布局）。 */
function findManifest(absDir) {
  for (const candidate of CONTENT_MANIFEST_CANDIDATES) {
    const file = path.join(absDir, ...candidate.split('/'))
    const entry = loadManifestFile(file)
    if (entry.exists) {
      if (entry.ok) {
        // 白名单叠加公共笔记清单声明的按书包；清单变动时重建白名单
        const dirRel = publicNotesDirForManifest(candidate)
        const notesFile = dirRel ? path.join(absDir, ...dirRel.split('/'), 'manifest.json') : ''
        let sig = ''
        let notesManifest = null
        if (notesFile) {
          try {
            const st = statSync(notesFile)
            sig = st.mtimeMs + ':' + st.size
            try { notesManifest = JSON.parse(readFileSync(notesFile, 'utf8')) } catch { /* 损坏清单不放大白名单 */ }
          } catch { /* 未收录公共笔记 */ }
        }
        if (!entry.allow || entry.publicNotesSig !== sig) {
          entry.allow = buildContentAllowList(entry.data, candidate, publicNotesAllowPaths(notesManifest, candidate))
          entry.publicNotesSig = sig
        }
      }
      return { candidate, file, entry }
    }
  }
  return null
}

/**
 * 检查一个目录能否作为外置内容目录。
 * reason: empty | not-found | missing-library | invalid-library
 */
export function inspectBooksDir(input) {
  const raw = typeof input === 'string' ? input.trim() : ''
  if (!raw) {
    return { configured: false, valid: false, booksDir: '', reason: 'empty', detail: '', layout: null, manifestPath: null }
  }
  const abs = normalizeBooksDir(raw)
  let info
  try {
    info = statSync(abs)
  } catch {
    return { configured: true, valid: false, booksDir: abs, reason: 'not-found', detail: '', layout: null, manifestPath: null }
  }
  if (!info.isDirectory()) {
    return { configured: true, valid: false, booksDir: abs, reason: 'not-found', detail: '', layout: null, manifestPath: null }
  }
  const found = findManifest(abs)
  if (!found) {
    return {
      configured: true, valid: false, booksDir: abs, reason: 'missing-library',
      detail: '需要 ' + CONTENT_MANIFEST_CANDIDATES.join(' 或 '), layout: null, manifestPath: null,
    }
  }
  const layout = found.candidate === CONTENT_MANIFEST_URL ? 'data' : 'legacy-reader'
  if (!found.entry.ok) {
    return {
      configured: true, valid: false, booksDir: abs, reason: 'invalid-library',
      detail: found.entry.errors.slice(0, 3).join('；'), layout, manifestPath: found.candidate,
    }
  }
  return {
    configured: true, valid: true, booksDir: abs, reason: null, detail: '',
    layout, manifestPath: found.candidate,
  }
}

/** 兼容旧调用：返回可用的内容目录，未配置/无效时返回 ''。 */
export function resolveBooksRoot(cfg) {
  const dir = typeof cfg === 'string' ? cfg : unwrap(cfg?.booksDir)
  const info = inspectBooksDir(typeof dir === 'string' ? dir : '')
  return info.valid ? info.booksDir : ''
}

/** 读取当前有效目录的清单对象（来自缓存）。 */
function readManifestData(info) {
  if (!info || !info.valid) return null
  const found = findManifest(path.resolve(info.booksDir))
  return found && found.entry.ok ? found.entry.data : null
}

function sourceErrorText(info) {
  if (!info.configured || info.reason === 'empty') {
    return '尚未选择内容目录：请在左侧「书房」面板点击「选择目录…」选择内容目录（含 data/library.json 与书稿目录），或在插件配置中设置 booksDir'
  }
  if (info.reason === 'not-found') {
    return `内容目录不存在：${info.booksDir}`
  }
  if (info.reason === 'missing-library') {
    return `内容目录缺少 data/library.json（或旧布局 reader/data/library.json）：${info.booksDir}`
  }
  if (info.reason === 'invalid-library') {
    return `内容目录的 library.json 无效：${info.detail}（${info.manifestPath || 'library.json'}，目录 ${info.booksDir}）`
  }
  return `内容目录不可用：${info.booksDir}`
}

// ---------- HTTP 响应工具 ----------

function textResponse(status, text, extra = {}) {
  return new Response(text, {
    status,
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...extra,
    },
  })
}

function jsonResponse(status, data, { head = false, extra = {} } = {}) {
  const body = JSON.stringify(data)
  return new Response(head ? null : body, {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'content-length': String(Buffer.byteLength(body)),
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...extra,
    },
  })
}

function etagForStat(info) {
  return 'W/"' + Math.trunc(info.mtimeMs).toString(36) + '-' + info.size.toString(36) + '"'
}

function isNotModified(request, etag, lastModified) {
  const headers = request && request.headers
  if (!headers) return false
  const inm = headers.get('if-none-match')
  if (inm) {
    const tags = inm.split(',').map((tag) => tag.trim())
    return tags.includes('*') || tags.includes(etag)
  }
  const ims = headers.get('if-modified-since')
  if (ims && lastModified) {
    const since = Date.parse(ims)
    if (Number.isFinite(since) && Date.parse(lastModified) <= since + 999) return true
  }
  return false
}

function fileResponse(body, type, { head = false, request = null, etag, lastModified = null } = {}) {
  const headers = {
    'cache-control': 'no-cache',
    'x-content-type-options': 'nosniff',
    etag,
  }
  if (lastModified) headers['last-modified'] = lastModified
  if (isNotModified(request, etag, lastModified)) {
    return new Response(null, { status: 304, headers })
  }
  headers['content-type'] = type
  headers['content-length'] = String(body.length)
  return new Response(head ? null : body, { status: 200, headers })
}

function mimeFor(file) {
  return MIME_TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream'
}

function isInside(base, target) {
  return target === base || target.startsWith(base + path.sep)
}

/** 在 rootDir 内解析一个安全相对路径，并用 realpath 防止符号链接逃逸。 */
async function resolveContainedFile(rootDir, rel) {
  if (!isSafeContentPath(rel)) return null
  const abs = path.join(rootDir, ...rel.split('/'))
  if (!isInside(rootDir, abs)) return null
  let rootReal
  let targetReal
  try {
    rootReal = await realpath(rootDir)
    targetReal = await realpath(abs)
  } catch {
    return null
  }
  if (!isInside(rootReal, targetReal)) return null
  let info
  try {
    info = await stat(targetReal)
  } catch {
    return null
  }
  if (!info.isFile()) return null
  return { file: targetReal, info }
}

async function serveContainedFile(rootDir, rel, request, head) {
  const resolved = await resolveContainedFile(rootDir, rel)
  if (!resolved) return null
  let body
  try {
    body = await readFile(resolved.file)
  } catch {
    return null
  }
  return fileResponse(body, mimeFor(resolved.file), {
    head,
    request,
    etag: etagForStat(resolved.info),
    lastModified: new Date(resolved.info.mtimeMs).toUTCString(),
  })
}

/**
 * 构造 `/books-reader` 前缀的 WebResource 处理器（Fetch Request → Response）。
 *   /books-reader/reader/{index.html,app.js,style.css,theme-ios.css,host/*,lib/*,...} → reader-core
 *   /books-reader/reader/data/library.json|relations.json → 外置内容目录的清单/关联
 *   /books-reader/<内容相对路径> → 仅限 library.json 白名单声明且 realpath 位于内容目录内
 * @param getBooksDir 每次请求时读取当前内容目录（可响应 volatile 配置变化）。
 * @param getMeta 可选：返回 `{ runtimeOverride }` 等状态元信息（供状态 API 展示）。
 */
export function createStaticResource(getBooksDir, getMeta = null) {
  const currentDir = () => {
    try {
      const value = typeof getBooksDir === 'function' ? getBooksDir() : ''
      return typeof value === 'string' ? value.trim() : ''
    } catch {
      return ''
    }
  }
  const currentMeta = () => {
    try {
      const value = typeof getMeta === 'function' ? getMeta() : null
      return value && typeof value === 'object' ? value : {}
    } catch {
      return {}
    }
  }

  function statusPayload(info, meta) {
    return {
      contract: CONTRACT,
      configured: info.configured,
      valid: info.valid,
      booksDir: info.booksDir,
      reason: info.reason,
      detail: info.detail || '',
      layout: info.layout || null,
      manifestPath: info.manifestPath || null,
      theme: 'reader-core',
      themeSource: 'theme-ios.css',
      reader: { ...READER_CORE_INFO },
      runtime: !!meta.runtimeOverride,
    }
  }

  return async function booksReaderResource(request) {
    const method = String((request && request.method) || 'GET').toUpperCase()
    if (method !== 'GET' && method !== 'HEAD') {
      return textResponse(405, 'method not allowed', { allow: 'GET, HEAD' })
    }
    const head = method === 'HEAD'

    let url
    let pathname
    try {
      url = new URL(request.url, 'http://books-reader.local')
      pathname = decodeURIComponent(url.pathname)
    } catch {
      return textResponse(400, 'bad request')
    }

    // 状态/目录校验 API：?path=... 可校验候选目录（不保存），省略则报告当前配置。
    if (pathname === STATUS_ENTRY) {
      const candidate = url.searchParams.get('path')
      const info = inspectBooksDir(candidate !== null ? candidate : currentDir())
      return jsonResponse(200, statusPayload(info, currentMeta()), { head })
    }

    if (pathname === ROUTE_PREFIX || pathname === ROUTE_PREFIX + '/') {
      return new Response(null, {
        status: 302,
        headers: { location: READER_ENTRY, 'cache-control': 'no-store' },
      })
    }
    if (!pathname.startsWith(ROUTE_PREFIX + '/')) {
      return textResponse(404, 'not found')
    }

    const rel = pathname.slice(ROUTE_PREFIX.length + 1)
    const parts = rel.split('/')
    if (parts.some((part) => part === '' || part === '.' || part === '..' || part.includes('\\') || part.includes('\0'))) {
      return textResponse(400, 'bad path')
    }

    // ---------- 阅读器内核命名空间 /books-reader/reader/... ----------
    if (rel === 'reader') {
      return new Response(null, {
        status: 302,
        headers: { location: READER_ENTRY, 'cache-control': 'no-store' },
      })
    }
    if (rel.startsWith('reader/')) {
      const assetRel = rel.slice('reader/'.length)

      if (assetRel === 'index.html') {
        const info = inspectBooksDir(currentDir())
        if (!info.valid) return textResponse(503, sourceErrorText(info))
        const res = await serveContainedFile(READER_CORE_ROOT, 'index.html', request, head)
        return res || textResponse(404, 'not found')
      }

      const baseAssetRel = assetRel.endsWith('.gz') ? assetRel.slice(0, -3) : assetRel
      if (baseAssetRel === CONTENT_MANIFEST_URL || baseAssetRel === CONTENT_RELATIONS_URL || baseAssetRel === CONTENT_SEARCH_INDEX_URL) {
        const info = inspectBooksDir(currentDir())
        if (!info.valid) return textResponse(503, sourceErrorText(info))
        const baseContentRel = baseAssetRel === CONTENT_MANIFEST_URL
          ? info.manifestPath
          : baseAssetRel === CONTENT_RELATIONS_URL
            ? relationsPathForManifest(info.manifestPath)
            : searchIndexPathForManifest(info.manifestPath)
        if (!baseContentRel) return textResponse(404, 'not found')
        const contentRel = assetRel.endsWith('.gz') ? baseContentRel + '.gz' : baseContentRel
        const res = await serveContainedFile(info.booksDir, contentRel, request, head)
        return res || textResponse(404, 'not found')
      }

      // reader-core 自带静态资源（含 host/dsh-base.css、host/dsh-final.css、host/dsh-embed.js、theme-ios.css 等）。
      const res = await serveContainedFile(READER_CORE_ROOT, assetRel, request, head)
      return res || textResponse(404, 'not found')
    }

    // ---------- 外置内容文件：仅白名单放行 ----------
    const info = inspectBooksDir(currentDir())
    if (!info.valid) {
      return textResponse(503, sourceErrorText(info))
    }
    const found = findManifest(path.resolve(info.booksDir))
    if (!found || !found.entry.ok || !found.entry.allow) {
      return textResponse(503, sourceErrorText(info))
    }
    if (!found.entry.allow.has(rel)) {
      return textResponse(404, 'not found')
    }
    const res = await serveContainedFile(info.booksDir, rel, request, head)
    return res || textResponse(404, 'not found')
  }
}

/** 供 `/books --json` 输出的精简书目。 */
function summarizeBooks(books) {
  return books.map((book) => ({
    id: book.id,
    title: book.title,
    author: book.author ?? '',
    era: book.era ?? '',
    type: book.type ?? '',
    editions: (Array.isArray(book.editions) ? book.editions : []).map((edition) => ({
      id: edition.id,
      name: edition.name ?? '',
      chapterCount: edition.chapterCount ?? 0,
    })),
  }))
}

/**
 * 插件入口。
 * @param ctx Cordis 上下文（需要 webServer、commands 服务）。
 * @param config `Config` schema 的原始配置面（booksDir 为 volatile 引用，读取时取当前值）。
 */
export function apply(ctx, config = {}) {
  const cfg = readConfig(config)
  if (!cfg.enabled) return

  // `/books set <路径>` 只在本次运行内临时覆盖目录；配置页保存新目录时自动恢复跟随配置。
  let runtimeBooksDir = ''
  let baseConfigDir = readConfig(config).booksDir
  const getConfiguredDir = () => {
    const current = readConfig(config).booksDir
    if (current !== baseConfigDir) {
      baseConfigDir = current
      runtimeBooksDir = ''
    }
    return current
  }
  const getBooksDir = () => {
    const configured = getConfiguredDir()
    return runtimeBooksDir || configured
  }
  const getMeta = () => ({ runtimeOverride: !!runtimeBooksDir })

  if (typeof ctx?.webServer?.register === 'function') {
    const disposeRoute = ctx.webServer.register({
      kind: 'prefix',
      path: ROUTE_PREFIX,
      resource: createStaticResource(getBooksDir, getMeta),
    })
    if (typeof disposeRoute === 'function' && typeof ctx.effect === 'function') {
      ctx.effect(() => disposeRoute, 'books-reader: web route')
    }
  }

  if (typeof ctx?.commands?.register === 'function') {
    const disposeCommand = ctx.commands.register({
      name: 'books',
      description: '书房：查看当前书库书目、切换临时内容目录（set|reset|path|refresh）并打开网页阅读器；--json 输出 books-reader/1 契约',
      handler: async (invocation) => {
        const raw = String(invocation?.rawInput ?? '').trim()
        const match = /^(\S+)(?:\s+([\s\S]*))?$/.exec(raw)
        const sub = match ? match[1] : ''
        const rest = match && match[2] ? match[2].trim() : ''

        if (sub === 'set') {
          const unquoted = rest.replace(/^(['"])(.*)\1$/, '$2').trim()
          if (!unquoted) {
            return { kind: 'error', text: '用法：/books set <内容目录路径>（需包含 data/library.json 与书稿目录）' }
          }
          const next = inspectBooksDir(unquoted)
          if (!next.valid) {
            return { kind: 'error', text: sourceErrorText(next) }
          }
          runtimeBooksDir = next.booksDir
          return {
            kind: 'success',
            text: `已临时切换到内容目录：${next.booksDir}（仅本次运行有效，不写入 profile；持久保存请在书房面板或插件配置中保存，/books reset 可恢复配置目录）`,
          }
        }

        if (sub === 'reset') {
          const had = !!runtimeBooksDir
          runtimeBooksDir = ''
          const current = inspectBooksDir(getConfiguredDir())
          if (!had) {
            return { kind: 'success', text: '当前没有临时内容目录，继续使用配置目录。' }
          }
          return {
            kind: 'success',
            text: current.valid
              ? `已恢复使用配置目录：${current.booksDir}`
              : `已清除临时内容目录；配置目录当前不可用：${sourceErrorText(current)}`,
          }
        }

        if (sub === 'path') {
          const info = inspectBooksDir(getBooksDir())
          if (!info.booksDir) {
            return { kind: 'error', text: sourceErrorText(info) }
          }
          const source = runtimeBooksDir ? '临时（本次运行）' : '配置'
          return {
            kind: 'success',
            text: info.valid
              ? `当前内容目录（${source}）：${info.booksDir}`
              : `当前内容目录（${source}，不可用）：${info.booksDir} — ${sourceErrorText(info)}`,
          }
        }

        if (sub === 'refresh') {
          if (!inspectBooksDir(getBooksDir()).valid) {
            return { kind: 'error', text: sourceErrorText(inspectBooksDir(getBooksDir())) }
          }
          return {
            kind: 'success',
            text: `已启用资源校验（ETag/Last-Modified）。刷新阅读器：在「书房」面板右下角点击「刷新」（通过宿主协议通知 iframe 重载并保留当前阅读位置），或关闭后重新打开书房即可重新加载 ${READER_ENTRY}`,
          }
        }

        if (sub && !sub.startsWith('-')) {
          return { kind: 'error', text: '用法：/books [--json] | /books path | /books set <路径> | /books reset | /books refresh' }
        }

        const info = inspectBooksDir(getBooksDir())
        if (!info.valid) {
          return { kind: 'error', text: sourceErrorText(info) }
        }
        const books = readManifestData(info)
        if (!books) {
          return {
            kind: 'error',
            text: `找不到有效的书库清单（${CONTENT_MANIFEST_CANDIDATES.join(' 或 ')}），请检查内容目录：${info.booksDir}`,
          }
        }
        if (raw.includes('--json')) {
          return {
            kind: 'success',
            text: JSON.stringify({
              contract: BOOKS_JSON_CONTRACT,
              hostContract: CONTRACT,
              reader: READER_ENTRY,
              content: { layout: info.layout, manifestPath: info.manifestPath },
              books: summarizeBooks(books.books),
            }),
          }
        }
        const titles = books.books.map((book) => book.title).filter(Boolean).join('、')
        return {
          kind: 'success',
          text: `书房已就绪：${titles}。在左侧栏打开「书房」阅读，入口 ${READER_ENTRY}`,
        }
      },
    })
    if (typeof disposeCommand === 'function' && typeof ctx.effect === 'function') {
      ctx.effect(() => disposeCommand, 'books-reader: command')
    }
  }
}
