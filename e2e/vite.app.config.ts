// SPDX-License-Identifier: AGPL-3.0-only
import { mergeConfig } from 'vite-plus'
import { e2eEnvDefine } from '../scripts/e2e-env-define.ts'
import root from '../vite.config.ts'
import { APP_PORT } from './local-service-support.ts'

// 整个应用的测试用打包（#1678）：同根目录的 vite.config.ts，只把 DEV / PROD 写成开发值（原因见 scripts/e2e-env-define.ts）。
// 预览服务器的端口给 APP_PORT（e2e/local-service-support.ts），与 playwright.config.ts 里整个应用的服务器一致。

export default mergeConfig(root, {
  define: e2eEnvDefine,
  // 不压缩：几条测试读类名（error.constructor.name）与 CSS 变量的原写法（#ffffff 不是 #fff），压缩会改掉；也让打包更快。
  build: { minify: false, cssMinify: false },
  preview: { host: '127.0.0.1', port: APP_PORT, strictPort: true },
})
