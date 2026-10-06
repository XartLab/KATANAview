import { defineConfig } from 'vitest/config'

// 单元测试：Node 环境，只跑 src 里的 *.test.ts；浏览器里的行为在 e2e/（Playwright）。
export default defineConfig({
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
})
