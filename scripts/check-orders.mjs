// SPDX-License-Identifier: AGPL-3.0-only
// 订单模型全量检查：按 ORDER_SHARD 分给几个进程同时跑，全过才算过。
import { spawn } from 'node:child_process'
import { availableParallelism } from 'node:os'

const shards = Math.max(1, Math.min(6, Math.floor(availableParallelism() / 2)))
const run = (index) =>
  new Promise((resolve) => {
    // 不属于分片的用例（主线对照等）只在第一份里跑
    const only = index === 1 ? 'deep' : 'deep order model'
    const child = spawn('pnpm', ['exec', 'vp', 'test', 'run', 'scripts/order-model.test.ts', '-t', `"${only}"`], {
      shell: true,
      env: { ...process.env, ORDER_DEEP: '1', ORDER_SHARD: `${index}/${shards}` },
    })
    let output = ''
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => (output += chunk))
    child.on('close', (code) => {
      console.log(`\n== 订单模型 ${index}/${shards} 退出码 ${code}\n${output}`)
      resolve(code === 0)
    })
  })
const passed = await Promise.all(Array.from({ length: shards }, (_, index) => run(index + 1)))
if (passed.includes(false)) process.exitCode = 1
