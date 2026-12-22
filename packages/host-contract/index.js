/**
 * books-reader host contract（books-reader-host/1）
 *
 * 阅读器内核、DSH 服务端、DSH 客户端共用的唯一契约：
 *   - 宿主同源路由与状态 API 地址；
 *   - 外部内容目录的清单位置、书稿路径转换与可服务文件白名单；
 *   - 嵌入模式的 postMessage 协议与属性名；
 *   - library.json / host-manifest.json 的最小结构校验。
 *
 * 纯 ESM、无 Node 专属依赖，浏览器与 Node 均可用。
 */

/** 宿主 API 契约版本（status API、内容目录约定、嵌入协议）。 */
export const CONTRACT = 'books-reader-host/1'

/** `/books --json` 命令输出的契约版本（保持与 0.1.x 兼容）。 */
export const BOOKS_JSON_CONTRACT = 'books-reader/1'

export const ROUTE_PREFIX = '/books-reader'
export const READER_DOC = 'reader/index.html'
export const READER_ENTRY = ROUTE_PREFIX + '/' + READER_DOC
export const STATUS_ENTRY = ROUTE_PREFIX + '/__dsh/status'

/** 内容目录里 library.json 的候选位置（新布局优先，其次兼容旧布局 reader/data/library.json）。 */
export const CONTENT_MANIFEST_CANDIDATES = Object.freeze([
  'data/library.json',
  'reader/data/library.json',
])

/** 阅读器相对自身索引页请求的数据 URL（由宿主映射到内容目录）。 */
export const CONTENT_MANIFEST_URL = 'data/library.json'
export const CONTENT_RELATIONS_URL = 'data/relations.json'
export const CONTENT_SEARCH_INDEX_URL = 'data/search-index.json'

/** 宿主 <-> 阅读器 iframe 的嵌入协议（postMessage）。 */
export const EMBED_PROTOCOL = Object.freeze({
  contract: CONTRACT,
  version: 1,
  source: 'books-reader',
  hostSource: 'books-reader-host',
  events: Object.freeze({ ready: 'ready' }),
  commands: Object.freeze({ refresh: 'refresh' }),
  attributes: Object.freeze({
    embed: 'data-dsh-embed',
    theme: 'data-dsh-theme',
    iosTheme: 'data-ios-theme',
  }),
})

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== ''
}

/**
 * 内容目录内的相对路径是否安全：POSIX 斜杠、无空段、无 `.`/`..`、
 * 无反斜杠/空字节/查询串/哈希，且不是绝对路径。
 */
export function isSafeContentPath(rel) {
  if (typeof rel !== 'string' || rel === '') return false
  if (rel.startsWith('/') || rel.includes('\\') || rel.includes('\0') || rel.includes('?') || rel.includes('#')) return false
  return rel.split('/').every((seg) => seg !== '' && seg !== '.' && seg !== '..')
}

/**
 * 阅读器清单里的 `file` / `plainFile` 是相对 `reader/index.html` 的 URL
 * （如 `../红楼梦/脂评汇本/001-第一回.md`）。去掉开头的一个 `../` 后，
 * 得到内容目录内的相对路径。非法返回 null。
 */
export function toContentPath(readerRelative) {
  if (typeof readerRelative !== 'string' || !readerRelative.startsWith('../')) return null
  const rel = readerRelative.slice(3)
  return isSafeContentPath(rel) ? rel : null
}

/** 与 library.json 同目录的 relations.json 路径；非法返回 null。 */
export function relationsPathForManifest(manifestPath) {
  if (!isSafeContentPath(manifestPath) || !manifestPath.endsWith('library.json')) return null
  return manifestPath.slice(0, -'library.json'.length) + 'relations.json'
}

/** 与 library.json 同目录的 public-notes/ 目录（公共笔记清单与按书包）；非法返回 null。 */
export function publicNotesDirForManifest(manifestPath = CONTENT_MANIFEST_URL) {
  if (!isSafeContentPath(manifestPath)) return null
  const dir = manifestPath.split('/').slice(0, -1).join('/')
  return (dir ? dir + '/' : '') + 'public-notes'
}

/**
 * 公共笔记清单（public-notes/manifest.json）声明的放行路径：
 * 清单自身 + 每本书的全量包 / 精选包（文件名只允许简单文件名，拒绝路径分隔与 ..）。
 * manifest 为解析后的清单对象（可为 null，此时只放行清单路径）。
 */
export function publicNotesAllowPaths(manifest, manifestPath = CONTENT_MANIFEST_URL) {
  const dir = publicNotesDirForManifest(manifestPath)
  if (!dir) return []
  const out = [dir + '/manifest.json']
  if (!manifest || typeof manifest !== 'object' || !manifest.books || typeof manifest.books !== 'object') return out
  for (const entry of Object.values(manifest.books)) {
    if (!entry || typeof entry !== 'object') continue
    for (const key of ['annotations', 'bookmarks', 'curatedAnnotations', 'curatedBookmarks']) {
      const file = entry[key]
      if (typeof file !== 'string' || !file) continue
      if (file.includes('/') || file.includes('\\') || file === '.' || file === '..') continue
      out.push(dir + '/' + file)
    }
  }
  return out
}

/** 与 library.json 同目录的 search-index.json 路径；非法返回 null。 */
export function searchIndexPathForManifest(manifestPath) {
  if (!isSafeContentPath(manifestPath) || !manifestPath.endsWith('library.json')) return null
  return manifestPath.slice(0, -'library.json'.length) + 'search-index.json'
}

/**
 * 校验 library.json 的最小结构。返回错误消息数组（空数组 = 通过）。
 * 只约束阅读器与宿主共同依赖的字段，不限制内容仓库自定义的元数据。
 */
export function validateLibrary(data) {
  const errors = []
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return ['library.json 顶层应为对象']
  }
  if (!Array.isArray(data.books) || data.books.length === 0) {
    errors.push('library.json.books 应为非空数组')
    return errors
  }
  const bookIds = new Set()
  data.books.forEach((book, bi) => {
    const at = `books[${bi}]`
    if (!book || typeof book !== 'object') {
      errors.push(`${at} 应为对象`)
      return
    }
    if (!isNonEmptyString(book.id)) errors.push(`${at}.id 缺失`)
    else if (bookIds.has(book.id)) errors.push(`${at}.id 重复：${book.id}`)
    else bookIds.add(book.id)
    if (!isNonEmptyString(book.title)) errors.push(`${at}.title 缺失`)
    if (!Array.isArray(book.editions) || book.editions.length === 0) {
      errors.push(`${at}.editions 应为非空数组`)
      return
    }
    const editionIds = new Set()
    book.editions.forEach((edition, ei) => {
      const eat = `${at}.editions[${ei}]`
      if (!edition || typeof edition !== 'object') {
        errors.push(`${eat} 应为对象`)
        return
      }
      if (!isNonEmptyString(edition.id)) errors.push(`${eat}.id 缺失`)
      else if (editionIds.has(edition.id)) errors.push(`${eat}.id 重复：${edition.id}`)
      else editionIds.add(edition.id)
      if (!isNonEmptyString(edition.name)) errors.push(`${eat}.name 缺失`)
      if (!Array.isArray(edition.chapters) || edition.chapters.length === 0) {
        errors.push(`${eat}.chapters 应为非空数组`)
        return
      }
      if (edition.chapterCount !== edition.chapters.length) {
        errors.push(`${eat}.chapterCount（${edition.chapterCount}）与 chapters 数量（${edition.chapters.length}）不一致`)
      }
      edition.chapters.forEach((chapter, ci) => {
        const cat = `${eat}.chapters[${ci}]`
        if (!chapter || typeof chapter !== 'object') {
          errors.push(`${cat} 应为对象`)
          return
        }
        if (chapter.n !== ci + 1) errors.push(`${cat}.n 应为 ${ci + 1}，实际 ${chapter.n}`)
        if (!isNonEmptyString(chapter.label)) errors.push(`${cat}.label 缺失`)
        if (!isNonEmptyString(chapter.name)) errors.push(`${cat}.name 缺失`)
        if (toContentPath(chapter.file) === null) errors.push(`${cat}.file 应为指向内容目录的 ../ 相对路径`)
        if (chapter.plainFile != null && toContentPath(chapter.plainFile) === null) {
          errors.push(`${cat}.plainFile 应为指向内容目录的 ../ 相对路径`)
        }
      })
    })
  })
  return errors
}

/**
 * 用清单构建内容目录白名单（内容目录相对路径）。
 * 只放行：清单/关联文件本身、清单中声明的章节原文、白话译文与书页链接。
 * 宿主不得直接按请求 URL 读取内容目录里的其它文件（README、.git、包配置等）。
 */
export function buildContentAllowList(library, manifestPath = CONTENT_MANIFEST_URL, extraAllowPaths = []) {
  const allow = new Set()
  if (isSafeContentPath(manifestPath)) {
    allow.add(manifestPath)
    const relationsPath = relationsPathForManifest(manifestPath)
    if (relationsPath) { allow.add(relationsPath); allow.add(relationsPath + '.gz') }
    const searchIndexPath = searchIndexPathForManifest(manifestPath)
    if (searchIndexPath) { allow.add(searchIndexPath); allow.add(searchIndexPath + '.gz') }
  }
  // 额外放行项（如公共笔记清单与其声明的按书包；调用方须已校验来源）
  for (const rel of extraAllowPaths || []) {
    if (isSafeContentPath(rel)) allow.add(rel)
  }
  const books = library && Array.isArray(library.books) ? library.books : []
  for (const book of books) {
    if (book && Array.isArray(book.links)) {
      for (const link of book.links) {
        const rel = link && toContentPath(link.href)
        if (rel) allow.add(rel)
      }
    }
    const editions = book && Array.isArray(book.editions) ? book.editions : []
    for (const edition of editions) {
      const chapters = edition && Array.isArray(edition.chapters) ? edition.chapters : []
      for (const chapter of chapters) {
        const file = chapter && toContentPath(chapter.file)
        if (file) allow.add(file)
        if (chapter && chapter.plainFile != null) {
          const plain = toContentPath(chapter.plainFile)
          if (plain) allow.add(plain)
        }
      }
    }
  }
  return allow
}

/** 校验 reader-core 的 host-manifest.json 与契约版本一致。返回错误数组。 */
export function validateHostManifest(manifest) {
  const errors = []
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return ['host-manifest.json 顶层应为对象']
  }
  if (manifest.contract !== CONTRACT) errors.push(`contract 应为 ${CONTRACT}，实际 ${manifest.contract}`)
  if (!isNonEmptyString(manifest.package)) errors.push('package 缺失')
  if (!isNonEmptyString(manifest.version)) errors.push('version 缺失')
  if (manifest.entry !== 'index.html') errors.push('entry 应为 index.html')
  const hm = manifest.hostMode
  if (!hm || typeof hm !== 'object') {
    errors.push('hostMode 缺失')
  } else {
    if (!isSafeContentPath(hm.script || '')) errors.push('hostMode.script 路径非法')
    for (const key of ['stylesBeforeTheme', 'stylesAfterTheme']) {
      if (!Array.isArray(hm[key]) || hm[key].some((item) => !isSafeContentPath(item))) {
        errors.push(`hostMode.${key} 应为安全的样式路径数组`)
      }
    }
    if (hm.embedAttribute !== EMBED_PROTOCOL.attributes.embed) errors.push('hostMode.embedAttribute 与契约不一致')
    if (hm.themeAttribute !== EMBED_PROTOCOL.attributes.theme) errors.push('hostMode.themeAttribute 与契约不一致')
  }
  const content = manifest.content
  if (!content || content.manifestUrl !== CONTENT_MANIFEST_URL) errors.push(`content.manifestUrl 应为 ${CONTENT_MANIFEST_URL}`)
  if (!content || content.relationsUrl !== CONTENT_RELATIONS_URL) errors.push(`content.relationsUrl 应为 ${CONTENT_RELATIONS_URL}`)
  const protocol = manifest.protocol
  if (!protocol || protocol.embed !== CONTRACT) errors.push(`protocol.embed 应为 ${CONTRACT}`)
  if (!protocol || protocol.readyType !== EMBED_PROTOCOL.events.ready) errors.push('protocol.readyType 与契约不一致')
  if (!protocol || protocol.refreshType !== EMBED_PROTOCOL.commands.refresh) errors.push('protocol.refreshType 与契约不一致')
  return errors
}
