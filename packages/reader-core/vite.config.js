import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { cpSync, rmSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.dirname(fileURLToPath(import.meta.url))
const outDir = path.join(root, '.vite-out')

// 先输出到临时目录再拷回固定位置：Vite 不允许 outDir 与 root 相同（会覆盖源码），
// 而阅读器对外必须保持固定文件布局 app.js + vendor/ionic.css（不产生按哈希命名的动态 chunk），
// 这样 host-dsh-server 白名单、Service Worker 预缓存、Capacitor 打包与 npm 包 files 列表都无需变更。
function emitToReaderLayout() {
  let watch = false
  return {
    name: 'emit-to-reader-layout',
    apply: 'build',
    configResolved(config) {
      watch = !!config.build.watch
    },
    closeBundle() {
      cpSync(path.join(outDir, 'app.js'), path.join(root, 'app.js'))
      cpSync(path.join(outDir, 'vendor'), path.join(root, 'vendor'), { recursive: true })
      if (!watch) rmSync(outDir, { recursive: true, force: true })
    },
  }
}

export default defineConfig({
  root,
  plugins: [vue(), emitToReaderLayout()],
  build: {
    outDir,
    emptyOutDir: true,
    target: 'es2022',
    cssCodeSplit: false,
    minify: true,
    sourcemap: false,
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      input: path.join(root, 'src', 'main.js'),
      output: {
        format: 'es',
        entryFileNames: 'app.js',
        assetFileNames: (assetInfo) => {
          const name = assetInfo && assetInfo.names ? assetInfo.names[0] : (assetInfo && assetInfo.name) || ''
          if (String(name).endsWith('.css')) return 'vendor/ionic.css'
          return 'vendor/[name][extname]'
        },
        codeSplitting: false,
      },
    },
  },
})
