// SPDX-License-Identifier: AGPL-3.0-only
// pnpm dev:all 与 pnpm dev:live 共用：开发用的环境变量、起子进程（日志加来源前缀）、连子孙一起停。

import { spawn, spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

/** 开发入口的环境变量。 */
export function devEnv() {
  // 交易模块（决策记录 0029）要数据目录才启用：没设就用系统临时目录下的一个固定目录，开发时下单、回放交易才有得用。
  const env = { ...process.env, KATANA_DATA_DIR: process.env.KATANA_DATA_DIR ?? join(tmpdir(), 'katana-dev-data') }
  // 交易所连接（菜单 › 连接里的 OKX）要服务装配了 OKX 才有 /connections 那一族路由（packages/service/src/dev/run.ts），
  // 没装配时连接窗照样列出 OKX，点保存就撞 404。默认连 OKX 官方公开行情：连接面跟正式入口一样齐，自己的模拟盘密钥能验；
  // 离线看整条链路用 KATANA_OKX=fake（只认文档里那组假密钥），只要模拟行情就 KATANA_OKX=（空）。外部给了值就照外部的。
  env.KATANA_OKX ??= 'live'
  return env
}

/** 起一个 pnpm 子进程，每行输出前加 [name]。 */
export function startChild(name, args, env) {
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
  return child
}

/** 连子孙一起停：POSIX 给整个进程组发信号，Windows 用 taskkill /T。 */
export function kill(child, signal) {
  if (child.exitCode !== null || child.pid === undefined) return
  try {
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'])
    else process.kill(-child.pid, signal)
  } catch {
    // 已经退出了。
  }
}

/** 停一个子进程并等它真的退出（5 秒没走就强杀），返回时端口已经放开。 */
export function stopChild(child) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve()
  return new Promise((resolve) => {
    child.once('exit', () => resolve())
    kill(child, 'SIGTERM')
    setTimeout(() => kill(child, 'SIGKILL'), 5000).unref()
  })
}
