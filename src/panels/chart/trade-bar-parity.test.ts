// SPDX-License-Identifier: AGPL-3.0-only
import { tradeBars } from '@katanaview/chart'
import { bucketRule, bucketStart } from '@katanaview/market/resample'
import { frameMs, parseFrame } from '@katanaview/market/frames'
import { SIM_INSTRUMENTS, createSimFeed } from '@katanaview/market/sim'
import { describe, expect, it } from 'vite-plus/test'

// 足迹、集群统计让时间柱从逐笔建（chartRule），其余走数据源的 K 线：两条路径的柱必须同开同收，
// 自定义周期（M7 不整除一天）也是，包括跨 UTC 午夜的那几根（#225）。

const NOW = Date.UTC(2026, 9, 6, 6, 0, 0)
const [SIM1] = SIM_INSTRUMENTS

describe('时间柱：逐笔建的柱与 K 线路径的柱对得上', () => {
  for (const frame of ['M7', 'M45', 'H3', 'S45']) {
    it(`${frame}：跨 UTC 午夜，逐笔建的每一根与数据源的 K 线同时间、同开高低收`, { timeout: 30_000 }, async () => {
      const feed = createSimFeed({ now: () => NOW, every: () => () => {} })
      const ms = frameMs(frame)!
      const symbol = SIM1.ref
      // 从午夜前两根（起点是桶的开头）到午夜后两根；周期不整除一天时午夜前最后一根被截短。
      const midnight = Date.UTC(2026, 9, 6)
      const start = bucketStart(midnight - 1, bucketRule(parseFrame(frame)!)) - ms
      const end = midnight + 2 * ms - 1
      const signal = new AbortController().signal
      const trades = await feed.getTrades!({ symbol, start, end, limit: Infinity, signal })
      expect(trades.length).toBeGreaterThan(0)
      const built = tradeBars({ type: 'time', ms }, SIM1.tickSize)
      built.push(trades)
      const bars = await feed.getBars({ symbol, interval: frame, start, end, limit: 10_000, signal })
      // 起点所在的桶可能从起点之前开始（K 线是整桶，逐笔只从 start 起）：对拍从第一个整桶起。
      const whole = bars.filter((bar) => bar.time >= start)
      expect(whole.length).toBeGreaterThanOrEqual(4)
      const byTime = new Map(built.bars.map((bar) => [bar.time, bar]))
      for (const bar of whole.slice(0, -1)) {
        const mine = byTime.get(bar.time)
        expect(mine, `${frame} @ ${new Date(bar.time).toISOString()}`).toBeDefined()
        expect([mine!.open, mine!.high, mine!.low, mine!.close]).toEqual([bar.open, bar.high, bar.low, bar.close])
      }
      // 次日 0 点重新起算：午夜那一根存在，而且是 K 线路径里的那一根。
      expect(byTime.has(midnight)).toBe(true)
      expect(whole.some((bar) => bar.time === midnight)).toBe(true)
    })
  }
})
