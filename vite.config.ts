// vp fmt（oxfmt）的格式契约。没有这份配置时 oxfmt 用自己的默认值——双引号 + 分号——
// 与本仓已提交的全部代码相反，`pnpm format` 会把整个仓库重写一遍，制造纯风格 diff。
// 已经发生过：一次 agent 交付里 orderflow-live.ts 与其测试被整体改成双引号加分号。
//
// 这个文件只服务 vp fmt。Next.js 不读它；vitest 读 vitest.config.ts，不受影响。
import { defineConfig } from 'vite-plus'

export default defineConfig({
  fmt: {
    semi: false,
    singleQuote: true,
    printWidth: 140,
    ignorePatterns: [
      '**/vendor/**',
      '**/node_modules/**',
      '**/.next/**',
      '**/kline-orderbook-chart-dist/**',
      '**/kline-orderbook-chart-demo/**',
      '**/..tv-udf-adapter/**',
    ],
  },
})
