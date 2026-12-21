// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'
import { parseRate, take, usage, type Bucket, type RateConfig } from './rate-limit.ts'

// 令牌桶的金样例（golden/rate-limit.golden.json）：固定时钟逐步喂，断言每一步放没放行、Retry-After 几秒、近一分钟用量。

type Step =
  | { op: 'take'; at: number; times?: number; expect: { allowed: boolean; retryAfterSec?: number } }
  | { op: 'usage'; at: number; expect: ReturnType<typeof usage> }

const golden = JSON.parse(readFileSync(new URL('./golden/rate-limit.golden.json', import.meta.url), 'utf8')) as {
  cases: { name: string; config: RateConfig; steps: Step[] }[]
  parse: { env: { perMinute?: string; burst?: string }; expect: RateConfig }[]
}

describe('MCP 令牌桶（金样例）', () => {
  for (const item of golden.cases)
    it(item.name, () => {
      let bucket: Bucket | null = null
      item.steps.forEach((step, index) => {
        if (step.op === 'usage') {
          expect(usage(bucket, step.at, item.config), `第 ${index} 步`).toEqual(step.expect)
          return
        }
        for (let time = 0; time < (step.times ?? 1); time += 1) {
          const result = take(bucket, step.at, item.config)
          bucket = result.bucket
          expect(
            result.allowed ? { allowed: true } : { allowed: false, retryAfterSec: result.retryAfterSec },
            `第 ${index} 步第 ${time + 1} 次`,
          ).toEqual(step.expect)
        }
      })
    })

  it('读配置：不合规矩的一项回默认', () => {
    for (const item of golden.parse) expect(parseRate(item.env), JSON.stringify(item.env)).toEqual(item.expect)
  })

  it('一分钟里被拒再多，用量记录也只留窗口内每秒一格（不随调用次数长）', () => {
    let bucket: Bucket | null = null
    for (let at = 0; at < 180_000; at += 10) bucket = take(bucket, at, { perMinute: 120, burst: 20 }).bucket
    expect(bucket!.seconds.length).toBeLessThanOrEqual(60)
  })
})
