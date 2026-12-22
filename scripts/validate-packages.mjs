#!/usr/bin/env node
/**
 * 校验 monorepo 包元数据、统一版本、host 契约与发布卫生。
 *
 * 用法：node scripts/validate-packages.mjs [repo-root]
 * 默认 repo-root 为本仓库根目录。
 *
 * 规则：
 *   - 四个工作区包（host-contract / reader-core / host-dsh-server / host-dsh-client）与根版本一致；
 *   - apps/mobile 的 package.json / package-lock.json、iOS MARKETING_VERSION、Android versionName 与根版本一致；
 *   - 服务端：dsh.bundle.patch、cordis.patch.yml 同时引用服务端与客户端包名、files 含 src/lib；
 *   - 客户端：exports["./client"]、bundle 使用 window.__ModuleLoader__.load 且 id 等于包名；
 *   - reader-core：host-manifest.json 符合契约且版本与包一致，入口声明 host 模式资源；
 *   - 发布文件不含本机绝对路径或常见密钥形状。
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { CONTRACT, validateHostManifest } from '../packages/host-contract/index.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const root = resolve(process.argv[2] ?? join(HERE, '..'))
const errors = []
const log = (...a) => console.log(...a)
const fail = (msg) => errors.push(msg)

function readJson(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')) } catch (e) { fail(`${file}: 无法解析 JSON：${e.message}`); return null }
}

const rootPkg = readJson(join(root, 'package.json'))
const packagesDir = join(root, 'packages')
if (!existsSync(packagesDir)) {
  console.error(`找不到 packages 目录：${packagesDir}`)
  process.exit(2)
}
const manifests = []
for (const name of readdirSync(packagesDir).sort()) {
  const dir = join(packagesDir, name)
  if (!statSync(dir).isDirectory()) continue
  const pkgPath = join(dir, 'package.json')
  if (!existsSync(pkgPath)) continue
  const pkg = readJson(pkgPath)
  if (pkg) manifests.push({ dir, pkg, name })
}

const byName = new Map(manifests.map((m) => [m.pkg.name, m]))
const expectedNames = [
  '@wenxpro/books-reader-host-contract',
  '@wenxpro/books-reader-core',
  '@wenxpro/dsh-books-reader',
  '@wenxpro/dsh-books-reader-client',
]
for (const name of expectedNames) if (!byName.has(name)) fail(`缺少工作区包：${name}`)
const extra = manifests.filter((m) => !expectedNames.includes(m.pkg.name))
if (extra.length) fail(`存在未纳入统一版本的工作区包：${extra.map((m) => m.pkg.name).join(', ')}`)

if (!rootPkg) fail('缺少根 package.json')
else {
  if (!Array.isArray(rootPkg.workspaces) || !rootPkg.workspaces.includes('packages/*')) fail('根 package.json 需声明 workspaces: ["packages/*"]')
  for (const m of manifests) {
    if (m.pkg.version !== rootPkg.version) fail(`版本不一致：根 ${rootPkg.version} vs ${m.pkg.name} ${m.pkg.version}`)
  }
}

const contractPkg = byName.get('@wenxpro/books-reader-host-contract')
const corePkg = byName.get('@wenxpro/books-reader-core')
const server = byName.get('@wenxpro/dsh-books-reader')
const client = byName.get('@wenxpro/dsh-books-reader-client')

function checkCommon(m) {
  const { pkg, dir } = m
  if (typeof pkg.name !== 'string' || !pkg.name.startsWith('@')) fail(`${pkg.name}: 包名应为带 scope 的包名`)
  if (pkg.private === true) fail(`${pkg.name}: 发布前不能保留 private: true`)
  if (pkg.license == null) fail(`${pkg.name}: 缺 license`)
  if (typeof pkg.version !== 'string' || !pkg.version) fail(`${pkg.name}: 缺 version`)
  if (!Array.isArray(pkg.files) || pkg.files.length === 0) fail(`${pkg.name}: 缺 files 白名单`)
  for (const entry of pkg.files ?? []) {
    if (!existsSync(join(dir, String(entry)))) fail(`${pkg.name}: files 条目不存在 ${entry}`)
  }
}
for (const m of manifests) checkCommon(m)

if (contractPkg) {
  const { pkg, dir } = contractPkg
  if (pkg.exports?.['.'] == null) fail('host-contract: exports 缺 "."')
  const entry = join(dir, 'index.js')
  if (!existsSync(entry)) fail('host-contract: 缺 index.js')
  else if (!readFileSync(entry, 'utf8').includes(`'${CONTRACT}'`)) fail(`host-contract: index.js 未声明契约 ${CONTRACT}`)
}

if (corePkg) {
  const { pkg, dir } = corePkg
  const manifestPath = join(dir, 'host-manifest.json')
  if (!existsSync(manifestPath)) fail('reader-core: 缺 host-manifest.json')
  else {
    let manifest = null
    try { manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) } catch (e) { fail('reader-core: host-manifest.json 无法解析：' + e.message) }
    if (manifest) {
      for (const e of validateHostManifest(manifest)) fail('reader-core: host-manifest.json ' + e)
      if (manifest.package !== pkg.name) fail(`reader-core: host-manifest package ${manifest.package} != ${pkg.name}`)
      if (manifest.version !== pkg.version) fail(`reader-core: host-manifest version ${manifest.version} != ${pkg.version}`)
      if (manifest.contract !== CONTRACT) fail(`reader-core: host-manifest contract ${manifest.contract} != ${CONTRACT}`)
      for (const rel of ['index.html', manifest.hostMode.script, ...manifest.hostMode.stylesBeforeTheme, ...manifest.hostMode.stylesAfterTheme, manifest.hostMode.themeSource]) {
        if (!existsSync(join(dir, rel))) fail(`reader-core: host-manifest 引用的文件不存在 ${rel}`)
      }
      const html = existsSync(join(dir, 'index.html')) ? readFileSync(join(dir, 'index.html'), 'utf8') : ''
      if (!html.includes('theme-ios.css') || !html.includes('host/dsh-base.css') || !html.includes('host/dsh-final.css') || !html.includes('host/dsh-embed.js')) {
        fail('reader-core: index.html 未按契约直接引用 theme-ios.css 与 host/* 嵌入资源')
      }
      if (html.includes('dsh-theme.css')) fail('reader-core: index.html 不应再引用服务端拼装的 dsh-theme.css')
      if (!pkg.files?.includes('server.mjs') || !existsSync(join(dir, 'server.mjs'))) fail('reader-core: 缺少本地预览服务 server.mjs')
      if (pkg.dependencies?.['@wenxpro/books-reader-host-contract'] !== pkg.version) {
        fail(`reader-core: dependency @wenxpro/books-reader-host-contract 应为 ${pkg.version}`)
      }
    }
  }
  const mobileDir = join(root, 'apps', 'mobile')
  if (!existsSync(join(mobileDir, 'package.json'))) fail('缺少 apps/mobile（原生 Capacitor App 工程）')
  else {
    const mobilePkg = readJson(join(mobileDir, 'package.json'))
    const buildScript = join(mobileDir, 'scripts', 'build-web.mjs')
    if (!existsSync(buildScript)) fail('apps/mobile: 缺 scripts/build-web.mjs')
    else {
      const build = readFileSync(buildScript, 'utf8')
      if (!build.includes("'reader-core'")) fail('apps/mobile: build-web.mjs 需从 packages/reader-core 取阅读器运行时')
      if (!build.includes('CONTENT_MANIFEST_CANDIDATES')) fail('apps/mobile: build-web.mjs 需读取外置内容目录的 library.json')
    }
    if (!existsSync(join(mobileDir, 'scripts', 'android-build.mjs'))) fail('apps/mobile: 缺 scripts/android-build.mjs（Android 通用构建前置检查）')
    if (mobilePkg?.scripts?.['build:android'] !== 'node scripts/android-build.mjs') fail('apps/mobile: package.json scripts.build:android 应指向 scripts/android-build.mjs')
    if (!existsSync(join(mobileDir, 'capacitor.config.json'))) fail('apps/mobile: 缺 capacitor.config.json')
    if (mobilePkg?.version !== rootPkg?.version) {
      fail(`apps/mobile: package.json 版本 ${mobilePkg?.version} 与根 ${rootPkg?.version} 不一致`)
    }
    const mobileLockPath = join(mobileDir, 'package-lock.json')
    if (!existsSync(mobileLockPath)) fail('apps/mobile: 缺 package-lock.json')
    else {
      const lock = readJson(mobileLockPath)
      if (lock && (lock.version !== rootPkg?.version || lock.packages?.['']?.version !== rootPkg?.version)) {
        fail(`apps/mobile: package-lock.json 版本与根 ${rootPkg?.version} 不一致`)
      }
    }
    const pbxPath = join(mobileDir, 'ios', 'App', 'App.xcodeproj', 'project.pbxproj')
    if (!existsSync(pbxPath)) fail('apps/mobile: 缺 ios/App/App.xcodeproj/project.pbxproj')
    else {
      const pbx = readFileSync(pbxPath, 'utf8')
      const versions = [...pbx.matchAll(/MARKETING_VERSION\s*=\s*([^;]+);/g)].map((m) => m[1].trim().replace(/^"|"$/g, ''))
      if (!versions.length) fail('apps/mobile: iOS project.pbxproj 缺 MARKETING_VERSION')
      for (const v of new Set(versions)) {
        if (v !== rootPkg?.version) fail(`apps/mobile: iOS MARKETING_VERSION ${v} 与根 ${rootPkg?.version} 不一致`)
      }
    }
    const gradlePath = join(mobileDir, 'android', 'app', 'build.gradle')
    if (!existsSync(gradlePath)) fail('apps/mobile: 缺 android/app/build.gradle')
    else {
      const gradle = readFileSync(gradlePath, 'utf8')
      const m = gradle.match(/versionName\s+["']([^"']+)["']/)
      if (!m) fail('apps/mobile: Android build.gradle 缺 versionName')
      else if (m[1] !== rootPkg?.version) fail(`apps/mobile: Android versionName ${m[1]} 与根 ${rootPkg?.version} 不一致`)
    }
  }
}

if (server) {
  const { pkg, dir } = server
  if (typeof pkg.engines?.dsh !== 'string' || pkg.engines.dsh === '') fail('server: 缺 engines.dsh')
  if (pkg.dsh?.bundle?.patch == null) fail('server: 缺 dsh.bundle.patch')
  if (pkg.icon == null || !existsSync(join(dir, String(pkg.icon).replace(/^\.\//, '')))) fail('server: 缺 icon 文件')
  if (!Array.isArray(pkg.files) || !pkg.files.includes('src') || !pkg.files.includes('lib')) fail('server: files 需包含 src 与 lib（内置 reader-core/契约运行时）')
  if (!existsSync(join(dir, 'src/index.js'))) fail('server: 缺 src/index.js')
  if (!existsSync(join(dir, 'lib/reader-core/index.html'))) fail('server: 缺构建产物 lib/reader-core/index.html（请运行 node scripts/sync-core.mjs）')
  if (!existsSync(join(dir, 'lib/host-contract.js'))) fail('server: 缺构建产物 lib/host-contract.js（请运行 node scripts/sync-core.mjs）')
  const patchPath = join(dir, String(pkg.dsh?.bundle?.patch ?? '').replace(/^\.\//, ''))
  if (!existsSync(patchPath)) fail(`server: bundle patch 不存在 ${patchPath}`)
  else {
    const patch = readFileSync(patchPath, 'utf8')
    if (!patch.includes(pkg.name)) fail(`server: cordis.patch.yml 未引用服务端包名 ${pkg.name}`)
    if (client && !patch.includes(client.pkg.name)) fail(`server: cordis.patch.yml 未引用客户端包名 ${client.pkg.name}`)
  }
}

if (client) {
  const { pkg, dir } = client
  if (pkg.dsh?.client == null) fail('client: 缺 dsh.client')
  if (typeof pkg.engines?.dsh !== 'string' || pkg.engines.dsh === '') fail('client: 缺 engines.dsh')
  if (pkg.icon == null || !existsSync(join(dir, String(pkg.icon).replace(/^\.\//, '')))) fail('client: 缺 icon 文件')
  if (pkg.dsh?.client?.platform !== 'web') fail('client: dsh.client.platform 应为 web')
  if (pkg.exports?.['./client'] == null) fail('client: exports 缺 "./client"')
  const bundlePath = join(dir, String(pkg.exports?.['./client'] ?? './lib/client.js').replace(/^\.\//, ''))
  if (!existsSync(bundlePath)) fail(`client: 客户端 bundle 不存在 ${bundlePath}`)
  else {
    const bundle = readFileSync(bundlePath, 'utf8')
    if (!bundle.includes('window.__ModuleLoader__.load')) fail('client: bundle 必须使用 window.__ModuleLoader__.load 登记')
    const idMatch = bundle.match(/id:\s*['"]([^'"]+)['"]/)
    if (!idMatch || idMatch[1] !== pkg.name) fail(`client: factory 登记 id 应等于包名 ${pkg.name}，实际 ${idMatch?.[1] ?? '缺失'}`)
    if (!bundle.includes(CONTRACT)) fail(`client: bundle 未声明宿主契约 ${CONTRACT}`)
  }
}

const SECRET_RE = /sk-(?:proj-|ant-|live_)?[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----/
function scanFile(path) {
  let text
  try { text = readFileSync(path, 'utf8') } catch { return }
  if (/\/Users\/[A-Za-z0-9_.-]+\/|\/Volumes\/[A-Za-z0-9_.-]+\/|\/home\/[A-Za-z0-9_.-]+\//.test(text)) fail(`${path}: 含本机绝对路径`)
  if (SECRET_RE.test(text)) fail(`${path}: 疑似硬编码密钥`)
}
function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.git') continue
    const p = join(dir, name)
    const st = statSync(p)
    if (st.isDirectory()) walk(p)
    else if (/\.(js|mjs|cjs|json|ya?ml|md|svg|css|html)$/.test(name) || name === 'LICENSE') scanFile(p)
  }
}
for (const m of manifests) {
  scanFile(join(m.dir, 'package.json'))
  for (const entry of m.pkg.files ?? []) {
    const p = join(m.dir, String(entry))
    if (existsSync(p)) {
      if (statSync(p).isDirectory()) walk(p)
      else scanFile(p)
    }
  }
}

if (errors.length > 0) {
  console.error(`❌ packages 校验失败（${root}）`)
  for (const e of errors) console.error('  -', e)
  process.exit(1)
}
log(`✅ packages 校验通过（${root}）`)
for (const m of manifests) log(`  ${m.pkg.name}@${m.pkg.version}`)
log(`  apps/mobile@${rootPkg?.version}（package.json / lock / iOS / Android 版本一致）`)
log(`  契约：${CONTRACT}（4 包统一版本 ${rootPkg?.version}）`)
