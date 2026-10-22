// SPDX-License-Identifier: AGPL-3.0-only
// 下载 Electron 的二进制（约 100 MB）：装依赖时不下（pnpm-workspace.yaml 里 electron 的安装脚本是关的），
// 要运行或打包外壳时跑一次：pnpm desktop:setup。Electron 自己的安装脚本，已经下载过会跳过。
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'

const install = createRequire(import.meta.url).resolve('electron/install.js')
const result = spawnSync(process.execPath, [install], { stdio: 'inherit' })
process.exit(result.status ?? 1)
