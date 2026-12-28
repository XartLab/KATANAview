// SPDX-License-Identifier: AGPL-3.0-only
// pnpm dev:all：一起起界面的开发服务器和本机服务（开发入口，带模拟市场）。
// 界面向同源的 /__katana/service 要服务的地址与 token（开发服务器的插件读服务写下的交接文件），所以两边起来界面就连得上；
// 服务没起时界面显示「未连接本机服务」的空态（决策记录 0005），所以这个脚本只是方便，不是必须。
// 多出来的参数原样交给界面的开发服务器（pnpm dev:all --port 5174）。
// --workbench（pnpm dev:workbench）：界面换成组件工作台（e2e/vite.config.ts 的开发服务器，/workbench.html），只改一个组件时用，
// 端口照测试台配置（E2E_PORT，默认 5330），服务放行它的来源。
// 任何一个退出就把另一个也停掉并带着退出码退出；Ctrl+C 两个一起停。每行输出前加来源，免得两边的日志混在一起。

import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { devEnv, kill, startChild } from './dev-processes.mjs'

const env = devEnv()
const workbench = process.argv[2] === '--workbench'
const preview = process.argv[2] === '--preview'
const rest = process.argv.slice(workbench ? 3 : 2)
if (workbench) env.KATANA_SERVICE_ORIGINS ??= `http://127.0.0.1:${env.E2E_PORT ?? 5330}`
let uiArgs = workbench ? ['exec', 'vp', 'dev', '--config', 'e2e/vite.config.ts', ...rest] : ['run', 'dev', ...rest]
if (preview) {
  // 预览与日常开发同时跑。单独分配服务端口，不复用工作台的连接、密钥、台账和引擎。
  for (const key of Object.keys(env)) {
    if (key === 'KATANA_OKX' && env[key] === 'live') continue
    if (key === 'KATANA_BINANCE' && env[key] === 'off') continue
    if (key.startsWith('KATANA_')) delete env[key]
  }
  const home = join(tmpdir(), 'katana-workbench-preview')
  env.KATANA_DATA_DIR = join(home, 'data')
  env.KATANA_SERVICE_HANDOFF = join(home, 'runtime', 'handoff.json')
  env.KATANA_SERVICE_ORIGINS = 'http://127.0.0.1:4173'
  env.KATANA_ENGINE_URL = 'off'
  uiArgs = [
    'exec',
    'vp',
    'preview',
    '--outDir',
    'dist/workbench-preview',
    '--host',
    '127.0.0.1',
    '--port',
    '4173',
    '--strictPort',
  ]
}
const children = [
  { name: workbench ? 'workbench' : 'ui', args: uiArgs },
  { name: 'service', args: ['run', 'dev:service'] },
].map(({ name, args }) => ({ name, child: startChild(name, args, env) }))

let stopping = false
function stop(code) {
  if (stopping) return
  stopping = true
  for (const { child } of children) kill(child, 'SIGTERM')
  // 5 秒还没走的强杀，免得留下占着端口的进程。
  setTimeout(() => {
    for (const { child } of children) kill(child, 'SIGKILL')
  }, 5000).unref()
  process.exitCode ??= code
}

for (const { name, child } of children) {
  child.on('exit', (code, signal) => {
    if (!stopping) console.log(`[${name}] 退出了（${signal ?? code}），把另一个也停掉`)
    stop(code ?? 1)
  })
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stop(0))
