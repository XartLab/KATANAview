// SPDX-License-Identifier: AGPL-3.0-only
import { lingui } from '@lingui/vite-plugin'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite-plus'
import { appVersionDefine } from '../scripts/app-version-define.ts'
import { messageClassesPlugin } from '../scripts/message-classes-plugin.ts'
import { serviceHandoffPlugin } from '../scripts/service-handoff-plugin.ts'

// 开发服务器把每个模块转换后的 source map 内联在文件末尾：测试台一个页面要取约 1200 个模块，其中指标脚本的编译器（binaryen 单个文件 13.6 MB）
// 连 source map 一起传到浏览器是 123 MB，每个用例的新页面都要重下、重解析，光编译一个脚本就多等 6 秒左右；其余模块也让一页多传 40 MB 左右
// （#1401 在 e2e 里量到：一个页面 87 MB → 43 MB，单个 worker 下打开页面 5.0 秒 → 3.5 秒，编译脚本 7.4 秒 → 1.0 秒）。
// 测试读的是画布像素和界面，用不到浏览器里的 source map，所以给转换结果一份空的。要在浏览器里调试时设 E2E_SOURCEMAPS=1 保留。
// `post`：排在别的转换后面，别人的 source map 才不会再被合出来。
const dropSourcemaps = (): Plugin => ({
  name: 'katana:e2e-drop-sourcemaps',
  enforce: 'post',
  transform(code, id) {
    if (process.env.E2E_SOURCEMAPS || !/\.[cm]?[jt]sx?(?:\?|$)/.test(id)) return null
    return { code, map: { mappings: '' } }
  },
})

// 面板截图测试台的开发服务器：只服务 e2e/harness（相对仓库根，Playwright 在根目录启动它），应用与包都从源码引。
export default defineConfig({
  root: 'e2e/harness',
  // 测试台也引到读版本号的外壳组件（关于窗口），同应用一样注入。
  define: appVersionDefine,
  // 用应用自己的 public：Agent 说明文件 /llms.txt 的测试取的是真文件。
  publicDir: '../../public',
  plugins: [
    react(),
    lingui({ macroTransform: true }),
    messageClassesPlugin(),
    serviceHandoffPlugin(),
    dropSourcemaps(),
  ],
  // 同应用：指标脚本的编译器不预打包（见根目录 vite.config.ts）。
  // zod 不预构建：应用（A2UI 目录）用 zod 3、market/service 用 zod 4，预构建按裸名 `zod` 只留一份，会把两边混成一个版本
  optimizeDeps: { exclude: ['assemblyscript', 'zod'] },
  worker: { plugins: () => [lingui({ macroTransform: true }), messageClassesPlugin()] },
  server: { host: '127.0.0.1', port: Number(process.env.E2E_PORT ?? 5330), strictPort: true },
})
