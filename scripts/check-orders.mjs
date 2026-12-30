// SPDX-License-Identifier: AGPL-3.0-only
// 订单模型全量检查：按 ORDER_SHARD 分给几个进程同时跑，全过才算过。
// 重放一个丢回执类的反例：pnpm check:orders --replay <交易所> <种子> <路径>（失败时会打印这一行）。
import { spawn } from 'node:child_process'
import { availableParallelism } from 'node:os'

const at = process.argv.indexOf('--replay')
const replay = at < 0 ? '' : process.argv.slice(at + 1, at + 4).join(' ')
const shards = replay ? 1 : Math.max(1, Math.min(6, Math.floor(availableParallelism() / 2)))
const run = (index) =>
  new Promise((resolve) => {
    // 不属于分片的用例（主线对照等）只在第一份里跑
    const only = replay ? `deep order model ${replay.split(' ')[0]}` : index === 1 ? 'deep' : 'deep order model'
    const child = spawn('pnpm', ['exec', 'vp', 'test', 'run', 'scripts/order-model.test.ts', '-t', `"${only}"`], {
      shell: true,
      env: { ...process.env, ORDER_DEEP: '1', ORDER_SHARD: `${index}/${shards}`, ORDER_REPLAY: replay },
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
