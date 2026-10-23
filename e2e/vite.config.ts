// SPDX-License-Identifier: AGPL-3.0-only
import { lingui } from '@lingui/vite-plugin'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite-plus'
import { appVersionDefine } from '../scripts/app-version-define.ts'
import { serviceHandoffPlugin } from '../scripts/service-handoff-plugin.ts'

// 面板截图测试台的开发服务器：只服务 e2e/harness（相对仓库根，Playwright 在根目录启动它），应用与包都从源码引。
export default defineConfig({
  root: 'e2e/harness',
  // 测试台也引到读版本号的外壳组件（关于窗口），同应用一样注入。
  define: appVersionDefine,
  // 用应用自己的 public：Agent 说明文件 /llms.txt 的测试取的是真文件。
  publicDir: '../../public',
  plugins: [react(), lingui({ macroTransform: true }), serviceHandoffPlugin()],
  // 同应用：指标脚本的编译器不预打包（见根目录 vite.config.ts）。
  optimizeDeps: { exclude: ['assemblyscript'] },
  worker: { plugins: () => [lingui({ macroTransform: true })] },
  server: { host: '127.0.0.1', port: Number(process.env.E2E_PORT ?? 5330), strictPort: true },
})
