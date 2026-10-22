// SPDX-License-Identifier: AGPL-3.0-only
// 开发外壳：窗口载入开发服务器（pnpm dev，有热更新），本机服务照常由外壳拉起（utilityProcess）。
// 先在另一个终端跑 pnpm dev；这里只打主进程、预加载脚本、服务进程三个入口（不拷界面），再起 Electron。
// 开发服务器不在默认地址时：KATANA_DESKTOP_DEV_URL=http://localhost:5174 pnpm desktop:dev。外壳只认回环地址的 http。
// 先要 pnpm desktop:setup 下载过 Electron。
import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const url = process.env.KATANA_DESKTOP_DEV_URL ?? 'http://localhost:5173'

const build = spawnSync(process.execPath, [join(packageRoot, 'scripts', 'build.mjs'), '--no-web'], { stdio: 'inherit' })
if (build.status !== 0) process.exit(build.status ?? 1)

const reachable = await fetch(url, { signal: AbortSignal.timeout(3000) }).then(
  () => true,
  () => false,
)
if (!reachable) {
  console.error(`连不上开发服务器 ${url}：先在另一个终端跑 pnpm dev（端口不同的话设 KATANA_DESKTOP_DEV_URL）。`)
  process.exit(1)
}

const electron = createRequire(import.meta.url)('electron')
const child = spawn(electron, [join(packageRoot, 'dist', 'main.cjs')], {
  stdio: 'inherit',
  env: { ...process.env, KATANA_DESKTOP_DEV_URL: url },
})
child.on('exit', (code) => process.exit(code ?? 0))
