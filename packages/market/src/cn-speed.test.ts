// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { cnSpeedRows, pushSample, sampleOf, speedOf, speedSlot } from './cn-speed'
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

  // 2026-12-04 是周五，开市。
  const beijing = (clock: string, date = '2026-12-04') => Date.parse(`${date}T${clock}+08:00`)
  const sample = (clock: string, price: number, date?: string) =>
    sampleOf(beijing(clock, date), [{ symbol: 'A', last: price }])
  const clocks = (ring: readonly { at: number }[]) =>
    ring.map((item) => new Date(item.at + 8 * 3_600_000).toISOString().slice(11, 16))

  it('缓冲：同一时刻覆盖、超过保留时长与份数的丢掉，从早到晚', () => {
    let ring = pushSample(pushSample([], sample('10:00:00', 1)), sample('10:01:00', 2))
    ring = pushSample(ring, sample('10:01:00', 3))
    expect(ring.map((item) => item.prices.get('A'))).toEqual([1, 3])
    expect(clocks(pushSample(ring, sample('10:11:00', 4)))).toEqual(['10:01', '10:11'])
    for (let minute = 12; minute < 40; minute++)
      ring = pushSample(ring, sample(`10:${minute}:00`, minute), { keepMs: 1e9, max: 5 })
    expect(clocks(ring)).toEqual(['10:35', '10:36', '10:37', '10:38', '10:39'])
  })

  it('时刻：午休算 11:30、收盘后算 15:00，开盘前与周末不收', () => {
    expect(speedSlot(beijing('12:10:00'))).toEqual({ at: beijing('11:30:00'), session: '2026-12-04|am' })
    expect(speedSlot(beijing('16:14:41'))).toEqual({ at: beijing('15:00:00'), session: '2026-12-04|pm' })
    expect(speedSlot(beijing('14:58:30'))?.at).toBe(beijing('14:58:30'))
    expect(speedSlot(beijing('09:26:00'))).toBeNull()
    expect(speedSlot(beijing('10:00:00', '2026-12-05'))).toBeNull()
  })

  it('不跨午休与隔夜：换了一段从头攒；收盘后一直是收盘前 5 分钟的差分', () => {
    // 保留时长放到一整天，剩下的只靠「同一段」把关。
    const day = { keepMs: 86_400_000 }
    const noon = pushSample(pushSample([], sample('11:25:00', 10), day), sample('11:30:00', 11), day)
    expect(clocks(pushSample(noon, sample('12:30:00', 11), day))).toEqual(['11:25', '11:30'])
    expect(clocks(pushSample(noon, sample('13:02:00', 12), day))).toEqual(['13:02'])
    let close = pushSample(pushSample([], sample('14:55:00', 10), day), sample('15:00:05', 11), day)
    close = pushSample(close, sample('16:00:00', 11), day)
    expect(cnSpeedRows(close, [{ symbol: 'A', last: 11 }], beijing('16:00:00'))[0]).toMatchObject({
      speed: 10,
      sampleMinutes: 5,
    })
    expect(clocks(pushSample(close, sample('09:31:00', 12, '2026-12-07'), { keepMs: 1e12 }))).toEqual(['09:31'])
  })

  it('快照没有交易时段、或跟缓冲不是同一天：不出涨速', () => {
    const ring = [sample('14:54:00', 10)!, sample('15:00:00', 11)!]
    for (const asOf of [beijing('09:10:00', '2026-12-07'), beijing('10:00:00', '2026-12-07')])
      expect(cnSpeedRows(ring, [{ symbol: 'A', last: 12 }], asOf)[0]).toMatchObject({ speed: null })
  })

  it('全市场表：每只票一行，样本不够的写分钟、涨速空', () => {
    const snap = (price: number) => [
      { symbol: 'A', name: 'a', last: price },
      { symbol: 'B', name: 'b', last: null },
    ]
    const ring = [sampleOf(beijing('10:00:00'), snap(10))!, sampleOf(beijing('10:05:00'), snap(10.5))!]
    expect(cnSpeedRows(ring, snap(10.5), beijing('10:05:00'))).toEqual([
      expect.objectContaining({ symbol: 'A', speed: 5, sampleMinutes: 5 }),
      expect.objectContaining({ symbol: 'B', speed: null, sampleMinutes: null }),
    ])
    expect(cnSpeedRows(ring.slice(1), snap(10.5), beijing('10:05:00'))[0]).toEqual(
      expect.objectContaining({ speed: null, sampleMinutes: 0 }),
    )
  })
})
