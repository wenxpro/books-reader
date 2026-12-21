import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.dirname(fileURLToPath(import.meta.url))

// 阅读器主程序由 Vite 打成单文件 app.js（固定文件名，不产生按哈希命名的动态 chunk），
// 样式资产（Ionic 核心样式）输出到 vendor/ionic.css；这样 host-dsh-server 白名单、
// Service Worker 预缓存、Capacitor 打包与 npm 包 files 列表都保持原有的固定文件布局。
export default defineConfig({
  root,
  plugins: [vue()],
  build: {
    outDir: root,
    emptyOutDir: false,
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
        inlineDynamicImports: true,
      },
    },
  },
})
