// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { OHLC } from '../coords'
import { volumeProfile } from './data-series'

// 固定区间、锚定成交量分布画图工具的动态 POC 与动态价值区（#679）：每根收完时，从区间开头到这一根的分布的 POC、价值区上下沿。
// 每根的高低正好占一个最小价位，量整根落在一行里，好手算。最小价位 1、每行 1 个最小价位、价值区 70%。

const bar = (time: number, low: number, up: boolean, volume: number): OHLC => ({
  time,
  open: up ? low : low + 1,
  close: up ? low + 1 : low,
  high: low + 1,
  low,
  volume,
})
const bars = [bar(0, 10, true, 5), bar(60, 12, true, 8), bar(120, 11, false, 20), bar(180, 12, true, 15)]

describe('画图工具的成交量分布：动态 POC 与价值区', () => {
  const vp = volumeProfile(bars, 0, 180, { rowsLayout: 'ticks', rows: 1, tick: 1, vaShare: 0.7, developing: true })!

  it('整段：行 10、11、12 的量是 5、20、23；POC 在 12 那行，70% 要 33.6，加下面的 20 就超了，价值区只有 12 那行', () => {
    expect(vp.rows.map((row) => row.up + row.down)).toEqual([5, 20, 23])
    expect([vp.poc, vp.vaFrom, vp.vaTo]).toEqual([2, 2, 2])
  })

  it('每根一个点：POC 10.5 → 12.5 → 11.5 → 12.5，价值区跟着变，最后一根就是整段的 POC 与价值区', () => {
    expect(vp.developing).toEqual([
      // 只有 10 那行（5）。
      { time: 0, poc: 10.5, vah: 11, val: 10 },
      // 5、0、8：POC 12；要 9.1，加下面空的 11 那行（0）还不够，再加 10 那行（5）就超了：价值区 11–12 两行。
      { time: 60, poc: 12.5, vah: 13, val: 11 },
      // 5、20、8：POC 11；要 23.1，上面 8 大过下面 5，加上去就超了。
      { time: 120, poc: 11.5, vah: 12, val: 11 },
      // 5、20、23：同整段。
      { time: 180, poc: 12.5, vah: 13, val: 12 },
    ])
  })

  it('不要动态线时不算', () => {
    expect(volumeProfile(bars, 0, 180, { rowsLayout: 'ticks', rows: 1, tick: 1 })!.developing).toBeNull()
  })
})
