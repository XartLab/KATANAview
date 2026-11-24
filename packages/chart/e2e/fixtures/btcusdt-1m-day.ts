// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../../src'
import { RAW } from './btcusdt-1m-day-data'

// 测试数据：币安现货公开接口录下的 BTCUSDT 1 分钟真实行情，一整天（2026-11-14 UTC，来源见 btcusdt-1m-day-data.ts），只用于测试，不进产品。
// 给「吸收」默认阈值的命中率核对用（#1136）；150 根的 btcusdt-1m.ts 太短，2–5% 只是几根柱。
// 录制格式：第一根的时间(ms)|基准价(分)|每根：开,高,低,收(相对基准价的分),量,主动买量(十万分之一)，按 1 分钟连续排，不丢精度。

const MINUTE = 60_000
const [t0Text, baseText, rowsText] = RAW.split('|')
const T0 = Number(t0Text)
const BASE = Number(baseText)
const price = (cents: string) => (BASE + Number(cents)) / 100
const amount = (units: string) => Number(units) / 100_000

export const DAY: Bar[] = rowsText.split(';').map((row, index) => {
  const [o, h, l, c, v, b] = row.split(',')
  return {
    time: T0 + index * MINUTE,
    open: price(o),
    high: price(h),
    low: price(l),
    close: price(c),
    volume: amount(v),
    buyVolume: amount(b),
  }
})
