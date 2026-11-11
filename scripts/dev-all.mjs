// SPDX-License-Identifier: AGPL-3.0-only
// pnpm dev:all：一起起界面的开发服务器和本机服务（开发入口，带模拟市场）。
// 界面向同源的 /__katana/service 要服务的地址与 token（开发服务器的插件读服务写下的交接文件），所以两边起来界面就连得上；
// 服务没起时界面显示「未连接本机服务」的空态（决策记录 0005），所以这个脚本只是方便，不是必须。
// 多出来的参数原样交给界面的开发服务器（pnpm dev:all --port 5174）。
// 任何一个退出就把另一个也停掉并带着退出码退出；Ctrl+C 两个一起停。每行输出前加来源，免得两边的日志混在一起。

import { spawn, spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

// 交易模块（决策记录 0029）要数据目录才启用：没设就用系统临时目录下的一个固定目录，开发时下单、回放交易才有得用。
const env = { ...process.env, KATANA_DATA_DIR: process.env.KATANA_DATA_DIR ?? join(tmpdir(), 'katana-dev-data') }
// 交易所连接（菜单 › 连接里的 OKX）要服务装配了 OKX 才有 /connections 那一族路由（packages/service/src/dev/run.ts），
// 没装配时连接窗照样列出 OKX，点保存就撞 404。默认连 OKX 官方公开行情：连接面跟正式入口一样齐，自己的模拟盘密钥能验；
// 离线看整条链路用 KATANA_OKX=fake（只认文档里那组假密钥），只要模拟行情就 KATANA_OKX=（空）。外部给了值就照外部的。
env.KATANA_OKX ??= 'live'

const children = [
  { name: 'ui', args: ['run', 'dev', ...process.argv.slice(2)] },
  { name: 'service', args: ['run', 'dev:service'] },
].map(({ name, args }) => {
  // 各占一个进程组（POSIX）：pnpm 底下还有 sh、vp、node 好几层，只杀 pnpm 会留下占着端口的孙进程。
  const child = spawn('pnpm', args, {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: process.platform === 'win32',
    detached: process.platform !== 'win32',
  })
  for (const stream of [child.stdout, child.stderr]) {
    createInterface({ input: stream }).on('line', (line) => console.log(`[${name}] ${line}`))
  }
  return { name, child }
})

// 连子孙一起停：POSIX 给整个进程组发信号，Windows 用 taskkill /T。
function kill(child, signal) {
  if (child.exitCode !== null || child.pid === undefined) return
  try {
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'])
    else process.kill(-child.pid, signal)
  } catch {
    // 已经退出了。
  }
}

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
