#!/usr/bin/env node
/**
 * 发布前校验：tag / 目标版本与根 package.json 及四个工作区包版本一致。
 *
 * 用法：
 *   node scripts/check-release-version.mjs <version-or-tag> [repo-root=.]
 * 例：
 *   node scripts/check-release-version.mjs v0.2.0
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { validateHostManifest } from '../packages/host-contract/index.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const raw = process.argv[2]
if (!raw) {
  console.error('用法：node scripts/check-release-version.mjs <version-or-tag> [repo-root]')
  process.exit(2)
}
const version = String(raw).replace(/^v/, '')
if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(version)) {
  console.error(`❌ 版本/tag 不是合法 semver：${raw}`)
  process.exit(1)
}
const root = resolve(process.argv[3] ?? join(HERE, '..'))
const packagesDir = join(root, 'packages')
if (!existsSync(packagesDir)) {
  console.error(`❌ 找不到 packages 目录：${packagesDir}`)
  process.exit(2)
}

const errors = []
const rootPkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
if (rootPkg.version !== version) errors.push(`根 package.json 版本为 ${rootPkg.version}，与 tag v${version} 不一致`)

const manifests = []
for (const name of readdirSync(packagesDir).sort()) {
  const dir = join(packagesDir, name)
  if (!statSync(dir).isDirectory()) continue
  const pkgPath = join(dir, 'package.json')
  if (!existsSync(pkgPath)) continue
  let pkg
  try { pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) } catch (e) {
    errors.push(`${pkgPath}: 无法解析 JSON：${e.message}`)
    continue
  }
  manifests.push({ dir, pkg })
}
if (manifests.length !== 4) errors.push(`期望 4 个工作区包（host-contract/reader-core/host-dsh-server/host-dsh-client），实际 ${manifests.length} 个`)

const names = new Set()
for (const { pkg, dir } of manifests) {
  if (pkg.version !== version) errors.push(`${pkg.name} 版本为 ${pkg.version}，与 tag v${version} 不一致`)
  if (pkg.private === true) errors.push(`${pkg.name} 仍是 private: true，不能发布`)
  if (typeof pkg.name !== 'string' || !pkg.name.startsWith('@')) errors.push(`包名应为带 scope 的包名：${pkg.name}`)
  if (names.has(pkg.name)) errors.push(`包名重复：${pkg.name}`)
  names.add(pkg.name)
  if (!pkg.license) errors.push(`${pkg.name} 缺 license`)
  if (pkg.dsh && !pkg.engines?.dsh) errors.push(`${pkg.name} 缺 engines.dsh`)
  if (pkg.name === '@wenxpro/books-reader-core') {
    const manifest = JSON.parse(readFileSync(join(dir, 'host-manifest.json'), 'utf8'))
    for (const e of validateHostManifest(manifest)) errors.push(`reader-core host-manifest.json：${e}`)
    if (manifest.version !== version) errors.push(`reader-core host-manifest version ${manifest.version} 与 tag v${version} 不一致`)
  }
}
for (const expected of [
  '@wenxpro/books-reader-host-contract', '@wenxpro/books-reader-core',
  '@wenxpro/dsh-books-reader', '@wenxpro/dsh-books-reader-client',
]) {
  if (!names.has(expected)) errors.push(`缺少工作区包：${expected}`)
}

if (errors.length > 0) {
  console.error(`❌ 发布版本校验失败（${root}）`)
  for (const e of errors) console.error('  -', e)
  process.exit(1)
}
console.log(`✅ 发布版本校验通过：tag v${version}`)
for (const { pkg } of manifests) console.log(`  ${pkg.name}@${pkg.version}`)
