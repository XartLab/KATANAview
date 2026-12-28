// SPDX-License-Identifier: AGPL-3.0-only
// 两市预测成交对金样例：turnover.vectors.json 由独立脚本照实现决定另写一遍口径算出，这里经原生模块逐项对上。
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'
import { ashareSumByClock, ashareTurnoverProjection, nativeModulePath, type AshareCumDay } from './index.ts'

type Vectors = {
  projection: {
    history: AshareCumDay[]
    today: AshareCumDay
    profileDays: number
    prevTotal: number
    rows: { clock: string; ratio: number; projected: number | null; status: string }[]
  }
}
const { projection } = JSON.parse(readFileSync(new URL('./turnover.vectors.json', import.meta.url), 'utf8')) as Vectors

describe.skipIf(!existsSync(nativeModulePath()))('两市预测成交（原生模块）', () => {
  it('每分钟的典型完成比例与预测和金样例一致；只用严格早于当天、已收盘的最近 5 天', () => {
    const rows = ashareTurnoverProjection(projection.today, projection.history)
    const byClock = new Map(rows.map((row) => [row.clock, row]))
    for (const want of projection.rows) {
      const got = byClock.get(want.clock)!
      expect(got.status).toBe(want.status)
      expect(got.ratio!).toBeCloseTo(want.ratio, 12)
      if (want.projected === null) expect(got.projected ?? null).toBeNull()
      else expect(got.projected! / want.projected).toBeCloseTo(1, 12)
      expect(got.profileDays).toBe(projection.profileDays)
      expect(got.prevTotal).toBe(projection.prevTotal)
    }
  })

  it('节奏少于 3 天不估', () => {
    const rows = ashareTurnoverProjection(projection.today, projection.history.slice(0, 2))
    expect(rows.every((row) => row.status === 'few_days' && (row.projected ?? null) === null)).toBe(true)
  })

  it('两市按分钟相加，只留两边都有的分钟', () => {
    expect(
      ashareSumByClock(
        [
          { clock: '09:30', cum: 1 },
          { clock: '09:31', cum: 2 },
        ],
        [{ clock: '09:31', cum: 5 }],
      ),
    ).toEqual([{ clock: '09:31', cum: 7 }])
  })
})
