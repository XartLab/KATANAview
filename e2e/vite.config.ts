// SPDX-License-Identifier: AGPL-3.0-only
import { lingui } from '@lingui/vite-plugin'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite-plus'
import { resolve } from 'node:path'
import { katanauiSourcePlugin } from '../scripts/katanaui-source-plugin.ts'
import { appVersionDefine } from '../scripts/app-version-define.ts'
import { e2eEnvDefine } from '../scripts/e2e-env-define.ts'
import { assetNamesPlugin } from '../scripts/asset-names-plugin.ts'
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

// 面板测试台：只服务 e2e/harness（相对仓库根，Playwright 在根目录启动它），应用与包都从源码引。
// 浏览器测试默认跑在它的打包产物上（`vp build` 一次，`vp preview` 给页面，#1678）：开发服务器一页要拉约 1500 个不打包的模块，
// 渲染进程约 1.2 GB，同一页连开几次就 Page crashed。设 E2E_DEV=1 才用开发服务器（本地改一点跑一个 spec，不必先打包）。
// 打包与缓存见 scripts/e2e-build.mjs；多页入口就是目录里的这几张 HTML。
const pages = ['panel', 'agents', 'definition-diff', 'ledger', 'local-service', 'run-cost']

export default defineConfig({
  root: 'e2e/harness',
  // 测试台也引到读版本号的外壳组件（关于窗口），同应用一样注入。
  // 打包产物里 import.meta.env.DEV 本来是 false：测试要的是开发服务器下的行为（未完成的面板、模拟 Agent 等只在开发里露出），所以只在这份测试台配置里写成开发。
  define: { ...appVersionDefine, ...e2eEnvDefine },
  // 用应用自己的 public：Agent 说明文件 /llms.txt 的测试取的是真文件。
  publicDir: '../../public',
  plugins: [
    katanauiSourcePlugin(),
    react(),
    // @katana-ui/react 的样式用 Tailwind（它的 ui.css）。
    tailwindcss(),
    lingui({ macroTransform: true }),
    messageClassesPlugin(),
    assetNamesPlugin(),
    serviceHandoffPlugin(),
    dropSourcemaps(),
  ],
  // 同应用：指标脚本的编译器不预打包（见根目录 vite.config.ts）。
  // zod 不预构建：应用（A2UI 目录）用 zod 3、market/service 用 zod 4，预构建按裸名 `zod` 只留一份，会把两边混成一个版本
  optimizeDeps: { exclude: ['assemblyscript', 'zod'] },
  worker: { format: 'es', plugins: () => [lingui({ macroTransform: true }), messageClassesPlugin()] },
  server: { host: '127.0.0.1', port: Number(process.env.E2E_PORT ?? 5330), strictPort: true },
  preview: { host: '127.0.0.1', port: Number(process.env.E2E_PORT ?? 5330), strictPort: true },
  build: {
    // 不压缩（同 e2e/vite.app.config.ts）：几条测试读类名（error.constructor.name）与 CSS 变量的原写法（#ffffff 不是 #fff），压缩会改掉；也让打包更快。
    minify: false,
    cssMinify: false,
    rollupOptions: {
      input: Object.fromEntries(pages.map((page) => [page, resolve(import.meta.dirname, 'harness', `${page}.html`)])),
    },
  },
})
