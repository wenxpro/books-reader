#!/usr/bin/env node
// books-reader · 本地预览 / 局域网静态服务（零构建；使用 host-contract 校验内容清单与白名单）
// 用法：
//   node packages/reader-core/server.mjs --content <内容目录> --port 8787
//   BOOKS_DIR=<内容目录> PORT=8787 node packages/reader-core/server.mjs
// 内容目录需包含 data/library.json（或旧布局 reader/data/library.json）与书稿目录。
// 手机与电脑连同一 Wi-Fi，用终端打印的「手机」地址打开。

import http from 'node:http'
import { createReadStream } from 'node:fs'
import { readFile, realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

import {
  CONTENT_MANIFEST_CANDIDATES, CONTENT_MANIFEST_URL, CONTENT_RELATIONS_URL, CONTENT_SEARCH_INDEX_URL,
  buildContentAllowList, isSafeContentPath, relationsPathForManifest, searchIndexPathForManifest,
  publicNotesDirForManifest, publicNotesAllowPaths, validateLibrary,
} from '@wenxpro/books-reader-host-contract'

const HERE = path.dirname(fileURLToPath(import.meta.url))

let contentArg = ''
let portArg = ''
const argv = process.argv.slice(2)
for (let i = 0; i < argv.length; i++) {
  const arg = argv[i]
  if (arg === '--content') contentArg = argv[++i] || ''
  else if (arg.startsWith('--content=')) contentArg = arg.slice('--content='.length)
  else if (arg === '--port') portArg = argv[++i] || ''
  else if (arg.startsWith('--port=')) portArg = arg.slice('--port='.length)
  else if (/^\d+$/.test(arg)) portArg = arg
  else if (arg === '--help' || arg === '-h') {
    console.log('用法：node packages/reader-core/server.mjs [--content <内容目录>] [--port 8787]')
    process.exit(0)
  } else {
    console.error('未知参数：' + arg)
    process.exit(2)
  }
}

const rawContent = contentArg || process.env.BOOKS_DIR || ''
if (!rawContent.trim()) {
  console.error('缺少内容目录：请使用 --content <内容目录> 或设置环境变量 BOOKS_DIR（示例：--content fixtures/hongloumeng-mini）')
  process.exit(2)
}
const CONTENT = path.resolve(rawContent)
const HOST = process.env.HOST || '0.0.0.0'
const PORT = Number(process.env.PORT || portArg || 8787)

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
}

function sendText(res, status, text, extra = {}) {
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extra,
  })
  res.end(text)
}

function lanAddresses() {
  const out = []
  const nets = os.networkInterfaces()
  for (const entries of Object.values(nets)) {
    for (const e of entries || []) {
      if (e.family === 'IPv4' && !e.internal) out.push(e.address)
    }
  }
  return out
}

function isInside(base, target) {
  return target === base || target.startsWith(base + path.sep)
}

async function findManifest() {
  for (const candidate of CONTENT_MANIFEST_CANDIDATES) {
    const file = path.join(CONTENT, ...candidate.split('/'))
    try {
      const st = await stat(file)
      if (st.isFile()) return { candidate, file, mtimeMs: st.mtimeMs, size: st.size }
    } catch { /* 尝试下一种布局 */ }
  }
  return null
}

async function publicNotesInfo(found) {
  const dirRel = publicNotesDirForManifest(found.candidate)
  if (!dirRel) return { sig: '', paths: [] }
  const file = path.join(CONTENT, ...dirRel.split('/'), 'manifest.json')
  let sig = ''
  try {
    const st = await stat(file)
    sig = st.mtimeMs + ':' + st.size
  } catch { /* 未收录公共笔记：只放行清单路径（访问仍是 404） */ }
  if (!sig) return { sig: '', paths: publicNotesAllowPaths(null, found.candidate) }
  let data = null
  try { data = JSON.parse(await readFile(file, 'utf8')) } catch { /* 损坏清单不放大白名单 */ }
  return { sig, paths: publicNotesAllowPaths(data, found.candidate) }
}

let state = null
async function contentState() {
  const found = await findManifest()
  if (!found) throw new Error(`找不到内容清单（${CONTENT_MANIFEST_CANDIDATES.join(' 或 ')}）：${CONTENT}`)
  const notes = await publicNotesInfo(found)
  if (state && state.file === found.file && state.mtimeMs === found.mtimeMs && state.size === found.size && state.publicNotesSig === notes.sig) return state
  const raw = await readFile(found.file, 'utf8')
  let manifest
  try { manifest = JSON.parse(raw) } catch (err) { throw new Error('内容清单不是合法 JSON：' + err.message) }
  const errors = validateLibrary(manifest)
  if (errors.length) throw new Error('内容清单无效：' + errors.slice(0, 3).join('；'))
  const relationsRel = relationsPathForManifest(found.candidate)
  state = {
    ...found,
    manifest,
    allow: buildContentAllowList(manifest, found.candidate, notes.paths),
    publicNotesSig: notes.sig,
    relationsFile: relationsRel ? path.join(CONTENT, ...relationsRel.split('/')) : null,
    searchIndexFile: (() => {
      const rel = searchIndexPathForManifest(found.candidate)
      return rel ? path.join(CONTENT, ...rel.split('/')) : null
    })(),
  }
  return state
}

const READER_FILES = new Set([
  'index.html', 'app.js', 'style.css', 'theme-ios.css', 'sw.js', 'manifest.webmanifest', 'host-manifest.json',
  'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png',
])
const READER_DIRS = ['lib/', 'host/', 'vendor/']
function isReaderAsset(rel) {
  return READER_FILES.has(rel) || READER_DIRS.some((dir) => rel.startsWith(dir))
}

async function resolveContained(rootDir, rel) {
  if (!isSafeContentPath(rel)) return null
  const abs = path.join(rootDir, ...rel.split('/'))
  if (!isInside(rootDir, abs)) return null
  let rootReal
  let targetReal
  try {
    rootReal = await realpath(rootDir)
    targetReal = await realpath(abs)
  } catch { return null }
  if (!isInside(rootReal, targetReal)) return null
  let st
  try { st = await stat(targetReal) } catch { return null }
  if (!st.isFile()) return null
  return { file: targetReal, stat: st }
}

async function serveFile(req, res, resolved, cacheControl) {
  res.writeHead(200, {
    'Content-Type': TYPES[path.extname(resolved.file).toLowerCase()] || 'application/octet-stream',
    'Content-Length': resolved.stat.size,
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
  })
  if (req.method === 'HEAD') {
    res.end()
    return
  }
  createReadStream(resolved.file).pipe(res)
}

const NO_CACHE = 'no-store, no-cache, must-revalidate'

const server = http.createServer(async (req, res) => {
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendText(res, 405, 'Method Not Allowed', { Allow: 'GET, HEAD' })
      return
    }
    const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'))
    res.on('finish', () => {
      const ua = String(req.headers['user-agent'] || '').replace(/\s+/g, ' ').slice(0, 90)
      const time = new Date().toLocaleTimeString('zh-CN', { hour12: false })
      console.log(`${time} ${req.method} ${url.pathname}${url.search} → ${res.statusCode}${ua ? ' | ' + ua : ''}`)
    })
    let pathname
    try { pathname = decodeURIComponent(url.pathname) } catch {
      sendText(res, 400, 'Bad Request')
      return
    }
    if (pathname === '/') {
      res.writeHead(302, { Location: '/reader/' })
      res.end()
      return
    }
    if (pathname === '/reader') {
      res.writeHead(302, { Location: '/reader/' })
      res.end()
      return
    }
    if (pathname.startsWith('/reader/') && pathname.endsWith('/')) pathname += 'index.html'

    const rel = pathname.slice(1)
    if (rel === 'reader/index.html' || rel.startsWith('reader/')) {
      const assetRel = rel === 'reader/index.html' ? 'index.html' : rel.slice('reader/'.length)
      const baseAssetRel = assetRel.endsWith('.gz') ? assetRel.slice(0, -3) : assetRel
      if (baseAssetRel === CONTENT_MANIFEST_URL || baseAssetRel === CONTENT_RELATIONS_URL || baseAssetRel === CONTENT_SEARCH_INDEX_URL) {
        const cs = await contentState()
        const baseTarget = baseAssetRel === CONTENT_MANIFEST_URL
          ? cs.file
          : baseAssetRel === CONTENT_RELATIONS_URL ? cs.relationsFile : cs.searchIndexFile
        const target = baseTarget && assetRel.endsWith('.gz') ? baseTarget + '.gz' : baseTarget
        if (!target) { sendText(res, 404, 'Not Found'); return }
        try {
          const st = await stat(target)
          if (!st.isFile()) throw new Error('not file')
          await serveFile(req, res, { file: target, stat: st }, NO_CACHE)
        } catch { sendText(res, 404, 'Not Found') }
        return
      }
      if (!isReaderAsset(assetRel)) { sendText(res, 404, 'Not Found'); return }
      const resolved = await resolveContained(HERE, assetRel)
      if (!resolved) { sendText(res, 404, 'Not Found'); return }
      await serveFile(req, res, resolved, NO_CACHE)
      return
    }

    if (!isSafeContentPath(rel)) {
      sendText(res, 400, 'Bad Path')
      return
    }
    const cs = await contentState()
    if (!cs.allow.has(rel)) {
      sendText(res, 404, 'Not Found')
      return
    }
    const resolved = await resolveContained(CONTENT, rel)
    if (!resolved) { sendText(res, 404, 'Not Found'); return }
    await serveFile(req, res, resolved, NO_CACHE)
  } catch (err) {
    console.error(err)
    sendText(res, 500, String(err && err.message ? err.message : err))
  }
})

server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    console.error('端口 ' + PORT + ' 已被占用。可以换一个：PORT=8788 node packages/reader-core/server.mjs --content ' + CONTENT)
  } else {
    console.error(err)
  }
  process.exit(1)
})

server.listen(PORT, HOST, async () => {
  const actualPort = server.address().port
  let summary = ''
  try {
    const cs = await contentState()
    summary = `内容目录：${CONTENT}（${cs.candidate}，${cs.manifest.books.length} 本书，${cs.manifest.books.reduce((n, b) => n + (b.editions || []).reduce((m, e) => m + (e.chapters || []).length, 0), 0)} 章/篇）`
  } catch (err) {
    console.error(err.message)
    server.close()
    process.exit(1)
  }
  console.log('')
  console.log('  books-reader · 手机阅读器')
  console.log('  ' + summary)
  console.log('  本机: http://localhost:' + actualPort + '/reader/')
  for (const ip of lanAddresses()) {
    console.log('  手机: http://' + ip + ':' + actualPort + '/reader/')
  }
  console.log('')
  console.log('  手机与电脑连同一 Wi-Fi，用「手机」地址打开；Ctrl+C 结束。')
  console.log('')
})
