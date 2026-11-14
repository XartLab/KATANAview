// SPDX-License-Identifier: AGPL-3.0-only
// pnpm dev:all：一起起界面的开发服务器和本机服务（开发入口，带模拟市场）。
// 界面向同源的 /__katana/service 要服务的地址与 token（开发服务器的插件读服务写下的交接文件），所以两边起来界面就连得上；
// 服务没起时界面显示「未连接本机服务」的空态（决策记录 0005），所以这个脚本只是方便，不是必须。
// 多出来的参数原样交给界面的开发服务器（pnpm dev:all --port 5174）。
// 任何一个退出就把另一个也停掉并带着退出码退出；Ctrl+C 两个一起停。每行输出前加来源，免得两边的日志混在一起。

import { devEnv, kill, startChild } from './dev-processes.mjs'

const env = devEnv()
const children = [
  { name: 'ui', args: ['run', 'dev', ...process.argv.slice(2)] },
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
