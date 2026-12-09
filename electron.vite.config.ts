import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

/* 路径别名与 tsconfig.json 的 paths 必须一致，改一处就要改另一处 */
const alias = {
  '@core': resolve('src/core'),
  '@components': resolve('src/components'),
  '@state': resolve('src/state'),
}

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias },
    /* 显式入口：electron-vite 6 不再猜 electron/main.ts。
       输入键固定为 index，产物才是 out/main/index.js（package.json 的 main 指向它） */
    build: { rollupOptions: { input: { index: resolve('electron/main.ts') } } },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias },
    build: { rollupOptions: { input: { index: resolve('electron/preload/index.ts') } } },
  },
  renderer: {
    root: '.',
    resolve: { alias },
    plugins: [react(), tailwindcss()],
    build: {
      rollupOptions: {
        input: { index: resolve('index.html') },
      },
    },
  },
})
