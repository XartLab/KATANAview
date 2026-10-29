// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { tpoLetter, tpoPoc, tpoProfiles, tpoValueArea } from './tpo'
import { DEFAULT_TPO, type Bar, type TpoOptions } from './types'

const DAY = Date.UTC(2026, 9, 8)
const MIN = 60_000

/** 一根 30 分钟柱：从当天 0 点起第 minute 分钟开，高低是 low、high。 */
const bar = (minute: number, low: number, high: number, day = DAY): Bar => ({
  time: day + minute * MIN,
  open: low,
  high,
  low,
  close: high,
  volume: 1,
})

// 一根柱一块：A 是 00:00 那根（99–103），B 是 00:30（102–104），01:00 那根缺了，D 是 01:30（103）。
const BARS = [bar(0, 99, 103), bar(30, 102, 104), bar(90, 103, 103)]
const run = (options: Partial<TpoOptions> = {}, bars = BARS, interval: number | null = 30 * MIN) =>
  tpoProfiles(bars, 1, 1, { ...DEFAULT_TPO, ...options }, interval)

describe('TPO（照 TradingView 的 TPO 图型）', () => {
  it('一根柱一块，按时间从时段开始数（缺了的柱字母照样往后数），字母放在柱的高低之间的每一行', () => {
    const [profile] = run()
    expect(profile.rows.map((row) => [row.key, row.blocks])).toEqual([
      [99, [0]],
      [100, [0]],
      [101, [0]],
      [102, [0, 1]],
      [103, [0, 1, 3]],
      [104, [1]],
    ])
    expect([...profile.barOf]).toEqual([
      [0, 0],
      [1, 1],
      [3, 2],
    ])
    expect([profile.from, profile.to]).toEqual([0, 2])
    // 不是时间柱时按柱的先后
    expect(run({}, BARS, null)[0].rows.at(-2)!.blocks).toEqual([0, 1, 2])
  })

  it('POC 是 TPO 最多的行；价值区照 ATAS 每次比上下各两行（共 9 个 TPO，要 6.3）：下 3 > 上 1 到 6，下 2 > 上 1 到 8', () => {
    // 行：99 A、100 A、101 A、102 AB、103 ABD、104 B
    const [profile] = run()
    expect(profile.poc).toBe(103)
    expect(profile.valueArea).toEqual({ low: 99, high: 103 })
  })

  it('初始平衡是开头两块的高低；设成 0 不画', () => {
    expect(run()[0].initialBalance).toEqual({ low: 99, high: 104 })
    expect(run({ initialBalance: 1 })[0].initialBalance).toEqual({ low: 99, high: 103 })
    expect(run({ initialBalance: 0 })[0].initialBalance).toBeNull()
  })

  it('每个 UTC 日一个轮廓，第二天从 A 重新数；按周时两天合成一个', () => {
    const bars = [...BARS, bar(0, 100, 101, DAY + 86_400_000)]
    const profiles = run({}, bars)
    expect(profiles.map((profile) => [profile.from, profile.to])).toEqual([
      [0, 2],
      [3, 3],
    ])
    expect(profiles[1].rows.map((row) => row.blocks)).toEqual([[0], [0]])
    expect(run({ period: 'week' }, bars).length).toBe(1)
  })

  it('给了 start 只算那一根起的时段，结果跟整段算出来的后半逐项相同（实时更新只重算最后一个时段，#1410）', () => {
    const day = 86_400_000
    const bars = [...BARS, bar(0, 100, 101, DAY + day), bar(30, 99, 102, DAY + day), bar(0, 98, 104, DAY + 2 * day)]
    const all = run({}, bars)
    expect(all.map((profile) => profile.from)).toEqual([0, 3, 5])
    for (const profile of all) {
      const tail = tpoProfiles(bars, 1, 1, DEFAULT_TPO, 30 * MIN, profile.from)
      expect(tail).toEqual(all.slice(all.indexOf(profile)))
    }
  })

  it('POC 并列时取离轮廓中间最近的，再一样取高的（照 ATAS UpdateTpoPoc）', () => {
    const row = (key: number, count: number) => ({ key, blocks: Array.from({ length: count }, (_, k) => k) })
    expect(tpoPoc([row(1, 2), row(2, 1), row(3, 2), row(4, 1), row(5, 1)])).toBe(3)
    expect(tpoPoc([row(1, 2), row(2, 1), row(3, 2)])).toBe(3)
    expect(tpoValueArea([row(1, 1), row(2, 4), row(3, 1)], 2, 0.7)).toEqual({ low: 2, high: 3 })
  })

  it('字母：A–Z 再 a–z，用完从 A 再来', () => {
    expect([0, 25, 26, 51, 52].map(tpoLetter)).toEqual(['A', 'Z', 'a', 'z', 'A'])
  })
})
