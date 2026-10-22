// SPDX-License-Identifier: AGPL-3.0-only
// 开发 / 测试入口的场所间谍（决策记录 0029 的验收）：包在回放场所外面，记下每一次发往场所的 submit，可以让 submit 卡住不回话。
// 只给真进程的协议测试用（standalone.test.ts 一类）：它们要证明「锁着时场所收到 0 次 submit」「发出去没回话就崩溃，重启后不重发」，
// 进程外面看不到场所，只能让进程自己写一份日志。两个环境变量，都只在开发 / 测试入口里认：
//   KATANA_TEST_VENUE_LOG=<文件>   每次 submit、restore（续上回放交易时把挂单接回场所）追加一行 JSON（种类、委托号、账户、品种、方向、量）；
//   KATANA_TEST_VENUE_HANG=<文件>  submit 到达场所之前，这个文件存在就卡住整个进程（模拟「发出去了，没收到回话」），等着被强杀；
//                                  先写日志再卡，所以日志里有这一次 submit。
// 正式入口（child.ts、index.ts）的依赖图里没有它（依赖规则 no-sim-in-product 把整个 dev/ 挡在外面）。

import { appendFileSync, existsSync } from 'node:fs'
import type { Venue } from '@katanaview/execution/venues'
import { createVenueSpy } from '@katanaview/execution/testing'

export function venueSpyFromEnv(env: NodeJS.ProcessEnv): ((venue: Venue) => Venue) | undefined {
  const logFile = env.KATANA_TEST_VENUE_LOG
  const hangFile = env.KATANA_TEST_VENUE_HANG
  if (!logFile && !hangFile) return undefined
  return createVenueSpy({
    onSubmit: (order) => {
      if (logFile)
        appendFileSync(
          logFile,
          `${JSON.stringify({ kind: 'submit', id: order.id, account: order.accountId, instrument: order.instrument, side: order.side, qty: order.qty })}\n`,
        )
      if (hangFile && existsSync(hangFile)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0)
    },
    onRestore: (orders) => {
      if (logFile)
        for (const order of orders) appendFileSync(logFile, `${JSON.stringify({ kind: 'restore', id: order.id })}\n`)
    },
  }).decorate
}
