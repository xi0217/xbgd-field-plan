import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      '@core': resolve('src/core'),
      '@components': resolve('src/components'),
      '@state': resolve('src/state'),
    },
  },
  test: {
    /* 只测 core/ 纯函数；组件与 DOM 行为走人工 + 截图，不引入 jsdom */
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
})
