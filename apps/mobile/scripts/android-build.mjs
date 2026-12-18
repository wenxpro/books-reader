#!/usr/bin/env node
// 构建 Android Debug APK（项目通用入口）：
//   npm run build:android            # 默认 assembleDebug
//   npm run build:android -- --offline
//   GRADLE_BIN=/path/to/gradle npm run build:android
//
// 前置检查：
//   - JDK 21+（Capacitor 7 / AGP 8.7.2 的 Java 编译目标为 21；默认 JDK 17 会报 invalid source release: 21）
//   - Android SDK（ANDROID_HOME / ANDROID_SDK_ROOT 或 android/local.properties 的 sdk.dir）
//   - Gradle：优先 GRADLE_BIN → 已下载完整的 Gradle wrapper 缓存 → 本机缓存的 Gradle 8.x（>=8.9）→ ./gradlew（需网络）
//
// 本机特定的 JDK/Gradle 路径与环境踩坑见工作区 .notes/android-build/，不写死在本仓库。
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const APP = path.resolve(HERE, '..')
const ANDROID = path.join(APP, 'android')
const IS_WIN = process.platform === 'win32'

function fail(message) {
  console.error('✗ ' + message)
  process.exit(1)
}

function execText(cmd, args, options = {}) {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...options }).trim()
  } catch (err) {
    const out = String((err && (err.stderr || err.stdout)) || err.message || err)
    return out.trim()
  }
}

function javaMajor(javaHome) {
  const bin = path.join(javaHome, 'bin', IS_WIN ? 'java.exe' : 'java')
  if (!existsSync(bin)) return 0
  const res = spawnSync(bin, ['-version'], { encoding: 'utf8' })
  const out = `${res.stderr || ''}\n${res.stdout || ''}`
  const m = /version "(\d+)(?:\.(\d+))?/.exec(out)
  if (!m) return 0
  return m[1] === '1' ? Number(m[2] || 0) : Number(m[1])
}

function findJdk21() {
  const candidates = []
  const add = (dir) => { if (dir && !candidates.includes(dir)) candidates.push(dir) }
  add(process.env.JAVA_HOME)
  if (process.platform === 'darwin' && existsSync('/usr/libexec/java_home')) {
    const home = execText('/usr/libexec/java_home', ['-v', '21'])
    if (home && !/Unable to find/i.test(home)) add(home)
  }
  const brewRoots = ['/opt/homebrew/opt', '/usr/local/opt']
  for (const root of brewRoots) {
    add(path.join(root, 'openjdk@21', 'libexec', 'openjdk.jdk', 'Contents', 'Home'))
    add(path.join(root, 'openjdk', 'libexec', 'openjdk.jdk', 'Contents', 'Home'))
  }
  const whichJava = execText(IS_WIN ? 'where' : 'which', ['java']).split(/\r?\n/)[0]
  if (whichJava) {
    try {
      const real = execText('readlink', ['-f', whichJava]) || whichJava
      add(path.resolve(path.dirname(real), '..'))
    } catch { /* ignore */ }
  }
  for (const home of candidates) {
    const major = javaMajor(home)
    if (major >= 21) return { home, major }
  }
  return null
}

function findGradle() {
  if (process.env.GRADLE_BIN) {
    const bin = process.env.GRADLE_BIN
    if (!existsSync(bin)) fail(`GRADLE_BIN 不存在：${bin}`)
    return { cmd: bin, label: `GRADLE_BIN=${bin}` }
  }
  const wrapperProps = path.join(ANDROID, 'gradle', 'wrapper', 'gradle-wrapper.properties')
  const dists = path.join(homedir(), '.gradle', 'wrapper', 'dists')
  if (existsSync(wrapperProps) && existsSync(dists)) {
    const props = readFileSync(wrapperProps, 'utf8')
    const m = /gradle-([\d.]+)-(?:all|bin)\.zip/.exec(props)
    const version = m ? m[1] : ''
    const wrapperDirs = existsSync(dists) ? readdirSync(dists).filter((name) => name.startsWith(`gradle-${version}-`)) : []
    for (const dir of wrapperDirs) {
      const hashRoot = path.join(dists, dir)
      for (const hash of readdirSync(hashRoot)) {
        const bin = path.join(hashRoot, hash, `gradle-${version}`, 'bin', IS_WIN ? 'gradle.bat' : 'gradle')
        if (existsSync(bin)) return { cmd: path.join(ANDROID, IS_WIN ? 'gradlew.bat' : 'gradlew'), label: `Gradle wrapper ${version}（已缓存）` }
      }
    }
  }
  // 回退：本机缓存的 Gradle 8.x（AGP 8.7 要求 >= 8.9；9.x 兼容性另算，不自动选）
  const cached = []
  if (existsSync(dists)) {
    for (const name of readdirSync(dists)) {
      const vm = /^gradle-(8\.\d+(?:\.\d+)?)-(?:bin|all)$/.exec(name)
      if (!vm) continue
      const version = vm[1]
      if (Number(version.split('.')[1] || 0) < 9) continue
      const root = path.join(dists, name)
      for (const hash of readdirSync(root)) {
        const bin = path.join(root, hash, `gradle-${version}`, 'bin', IS_WIN ? 'gradle.bat' : 'gradle')
        if (existsSync(bin)) cached.push({ version, bin })
      }
    }
  }
  cached.sort((a, b) => b.version.localeCompare(a.version, 'en', { numeric: true }))
  if (cached.length) {
    return { cmd: cached[0].bin, label: `本机缓存 Gradle ${cached[0].version}（wrapper 未完整下载时的回退）` }
  }
  return { cmd: path.join(ANDROID, IS_WIN ? 'gradlew.bat' : 'gradlew'), label: 'Gradle wrapper（需联网下载）' }
}

function findAndroidSdk() {
  if (process.env.ANDROID_HOME && existsSync(process.env.ANDROID_HOME)) return process.env.ANDROID_HOME
  if (process.env.ANDROID_SDK_ROOT && existsSync(process.env.ANDROID_SDK_ROOT)) return process.env.ANDROID_SDK_ROOT
  const localProps = path.join(ANDROID, 'local.properties')
  if (existsSync(localProps)) {
    const m = /^sdk\.dir=(.+)$/m.exec(readFileSync(localProps, 'utf8'))
    if (m && existsSync(m[1].trim())) return m[1].trim()
  }
  return ''
}

const jdk = findJdk21()
if (!jdk) {
  fail('找不到 JDK 21+。Capacitor 7 / AGP 8.7.2 以 Java 21 编译（JDK 17 会报 invalid source release: 21）。\n  请安装 JDK 21 并设置 JAVA_HOME，例如：JAVA_HOME=/path/to/jdk-21 npm run build:android')
}
const sdk = findAndroidSdk()
if (!sdk) {
  fail('找不到 Android SDK。请设置 ANDROID_HOME / ANDROID_SDK_ROOT，或在 apps/mobile/android/local.properties 写入 sdk.dir=<SDK 路径>。')
}
const gradle = findGradle()
console.log(`JDK ${jdk.major}: ${jdk.home}`)
console.log(`Android SDK: ${sdk}`)
console.log(`Gradle: ${gradle.label}`)

const extra = process.argv.slice(2)
const args = ['assembleDebug', ...extra]
const env = {
  ...process.env,
  JAVA_HOME: jdk.home,
  ANDROID_HOME: sdk,
  PATH: `${path.join(jdk.home, 'bin')}${path.delimiter}${process.env.PATH || ''}`,
}
const result = spawnSync(gradle.cmd, args, { cwd: ANDROID, env, stdio: 'inherit' })
if (result.error) fail('启动 Gradle 失败：' + result.error.message)
if (result.status !== 0) process.exit(result.status ?? 1)

const apk = path.join(ANDROID, 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk')
if (existsSync(apk)) {
  const mb = (statSync(apk).size / 1024 / 1024).toFixed(1)
  console.log(`✓ APK: ${path.relative(APP, apk)} (${mb} MB)`)
} else {
  console.log('构建完成，但未找到默认 debug APK 路径，请检查 Gradle 输出。')
}
