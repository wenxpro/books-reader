#!/usr/bin/env node
/**
 * 把工作区里的 host-contract 与 reader-core 运行时打包进 host-dsh-server 的 lib/：
 *   packages/host-dsh-server/lib/host-contract.js   ← packages/host-contract/index.js
 *   packages/host-dsh-server/lib/reader-core/**     ← packages/reader-core 静态运行时
 *
 * 生成物属于构建产物（gitignore），每次 pretest / prepack / CI 都会重新生成，
 * 因此 monorepo 内部不存在跨仓库同步漂移。
 *
 * 用法：node scripts/sync-core.mjs [--check]
 */
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { validateHostManifest, CONTRACT } from '../packages/host-contract/index.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')
const CORE = path.join(ROOT, 'packages', 'reader-core')
const CONTRACT_SRC = path.join(ROOT, 'packages', 'host-contract', 'index.js')
const SERVER = path.join(ROOT, 'packages', 'host-dsh-server')
const LIB = path.join(SERVER, 'lib')
const CORE_DEST = path.join(LIB, 'reader-core')
const CONTRACT_DEST = path.join(LIB, 'host-contract.js')
const CHECK = process.argv.includes('--check')

const CORE_FILES = [
  'index.html', 'app.js', 'style.css', 'theme-ios.css', 'sw.js', 'manifest.webmanifest',
  'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png',
  'host-manifest.json',
]
const CORE_DIRS = ['lib', 'host', 'vendor']

function fail(message) {
  console.error('✗ ' + message)
  process.exit(1)
}

const manifest = JSON.parse(readFileSync(path.join(CORE, 'host-manifest.json'), 'utf8'))
const manifestErrors = validateHostManifest(manifest)
if (manifestErrors.length) fail('reader-core/host-manifest.json 不符合契约：' + manifestErrors.join('；'))
if (manifest.contract !== CONTRACT) fail('host-manifest 契约版本不一致')
for (const rel of ['index.html', manifest.hostMode.script, ...manifest.hostMode.stylesBeforeTheme, ...manifest.hostMode.stylesAfterTheme, manifest.hostMode.themeSource]) {
  if (!existsSync(path.join(CORE, rel))) fail('reader-core 缺少文件：' + rel)
}
const corePkg = JSON.parse(readFileSync(path.join(CORE, 'package.json'), 'utf8'))
if (corePkg.version !== manifest.version) fail(`reader-core 版本不一致：package.json ${corePkg.version} vs host-manifest ${manifest.version}`)

function listFiles(dir, base = dir, out = []) {
  for (const name of readdirSync(dir).sort()) {
    if (name === '.DS_Store' || name === 'node_modules') continue
    const abs = path.join(dir, name)
    const st = statSync(abs)
    if (st.isDirectory()) listFiles(abs, base, out)
    else out.push(path.relative(base, abs).split(path.sep).join('/'))
  }
  return out
}

function digestTree(rootDir) {
  const hash = createHash('sha256')
  for (const rel of listFiles(rootDir)) {
    hash.update(rel + '\0')
    hash.update(readFileSync(path.join(rootDir, rel)))
    hash.update('\0')
  }
  return hash.digest('hex')
}

if (CHECK) {
  const problems = []
  if (!existsSync(CONTRACT_DEST) || !readFileSync(CONTRACT_DEST).equals(readFileSync(CONTRACT_SRC))) {
    problems.push('packages/host-dsh-server/lib/host-contract.js 与 host-contract 源不一致，请运行 node scripts/sync-core.mjs')
  }
  if (!existsSync(CORE_DEST)) {
    problems.push('缺少 packages/host-dsh-server/lib/reader-core，请运行 node scripts/sync-core.mjs')
  } else {
    for (const rel of listFiles(CORE_DEST)) {
      const src = path.join(CORE, rel)
      const dst = path.join(CORE_DEST, rel)
      if (!existsSync(src) || !readFileSync(src).equals(readFileSync(dst))) {
        problems.push(`reader-core 运行时不同步：${rel}`)
      }
    }
    const expected = []
    for (const file of CORE_FILES) expected.push(file)
    for (const dir of CORE_DIRS) for (const rel of listFiles(path.join(CORE, dir))) expected.push(dir + '/' + rel)
    for (const rel of expected) {
      if (!existsSync(path.join(CORE_DEST, rel))) problems.push(`lib/reader-core 缺少文件：${rel}`)
    }
  }
  if (problems.length) {
    for (const p of problems) console.error('✗ ' + p)
    process.exit(1)
  }
  console.log(`✓ host-dsh-server 内置运行时与工作区一致（contract ${CONTRACT}，sha256 ${digestTree(CORE_DEST).slice(0, 12)}）`)
  process.exit(0)
}

rmSync(LIB, { recursive: true, force: true })
mkdirSync(CORE_DEST, { recursive: true })

// 1) 契约包源码 → server/lib/host-contract.js（纯 ESM，无外部依赖）
cpSync(CONTRACT_SRC, CONTRACT_DEST)

// 2) reader-core 运行时 → server/lib/reader-core/
for (const file of CORE_FILES) cpSync(path.join(CORE, file), path.join(CORE_DEST, file))
for (const dir of CORE_DIRS) cpSync(path.join(CORE, dir), path.join(CORE_DEST, dir), { recursive: true })

console.log(`✓ 已生成 packages/host-dsh-server/lib（contract ${CONTRACT}，reader-core ${corePkg.version}，sha256 ${digestTree(CORE_DEST).slice(0, 12)}）`)
