// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { cnSpeedRows, CN_SPEED_KEEP_MS, pushSample, sampleOf, speedOf } from './cn-speed'
import vectors from './cn-speed.vectors.json'

describe('5 分钟涨速（复盘吧 Z09 口径）', () => {
  for (const item of vectors.cases) {
    it(item.name, () => {
      const result = speedOf(item.points.map(([at, price]) => ({ at: at as number, price: price as number | null })))
      expect(result.sampleMinutes).toBe(item.sampleMinutes)
      if (item.speed === null) expect(result.speed).toBeNull()
      else expect(result.speed).toBeCloseTo(item.speed, 9)
    })
  }

  it('缓冲：同一时刻覆盖、超过保留时长与份数的丢掉，从早到晚', () => {
    const at = (minute: number, price: number) => sampleOf(minute * 60_000, [{ symbol: 'A', last: price }])
    let ring = [at(0, 1), at(1, 2)]
    ring = pushSample(ring, at(1, 3))
    expect(ring.map((item) => item.prices.get('A'))).toEqual([1, 3])
    ring = pushSample(ring, at(CN_SPEED_KEEP_MS / 60_000 + 1, 4))
    expect(ring.map((item) => item.at / 60_000)).toEqual([1, 11])
    for (let minute = 12; minute < 40; minute++) ring = pushSample(ring, at(minute, minute), { keepMs: 1e9, max: 5 })
    expect(ring.map((item) => item.at / 60_000)).toEqual([35, 36, 37, 38, 39])
  })

  it('全市场表：每只票一行，样本不够的写分钟、涨速空', () => {
    const snap = (price: number) => [
      { symbol: 'A', name: 'a', last: price },
      { symbol: 'B', name: 'b', last: null },
    ]
    const ring = [sampleOf(0, snap(10)), sampleOf(300_000, snap(10.5))]
    expect(cnSpeedRows(ring, snap(10.5))).toEqual([
      expect.objectContaining({ symbol: 'A', speed: 5, sampleMinutes: 5 }),
      expect.objectContaining({ symbol: 'B', speed: null, sampleMinutes: null }),
    ])
    expect(cnSpeedRows(ring.slice(1), snap(10.5))[0]).toEqual(
      expect.objectContaining({ speed: null, sampleMinutes: 0 }),
    )
  })
})
