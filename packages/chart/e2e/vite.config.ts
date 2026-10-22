// SPDX-License-Identifier: AGPL-3.0-only
import { defineConfig } from 'vite-plus'

// e2e 测试台的开发服务器：只服务 e2e/harness（相对仓库根，Playwright 在根目录启动它），引擎从工作区包直接引源码。
export default defineConfig({
  root: 'e2e/harness',
  server: { host: '127.0.0.1', port: Number(process.env.CHART_E2E_PORT ?? 5320), strictPort: true },
})
