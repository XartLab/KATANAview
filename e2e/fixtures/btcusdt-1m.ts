import type { Bar } from '@katanaview/chart'
import { RAW } from './btcusdt-1m-data'

// 测试数据：币安公开接口录下的 BTCUSDT 1 分钟真实行情（录制时间见 btcusdt-1m-data.ts），只用于测试与预览页，不进产品。
// 录制格式（为了能从浏览器里搬出来，压得很紧）：
// T0|基准价(分)|第一个事件的时间(ms)|历史|事件
// 历史每根：开,高,低,收(相对基准价的分),量(千分之一),主动买量(千分之一)，按 1 分钟连续排。
// 事件：距上一个事件的十分之一秒,第几分钟(相对 T0),开,高,低,收,量,主动买量 —— 每次轮询币安时这一分钟 K 线的真实值，只记变化。

const MINUTE = 60_000
const [t0Text, baseText, atText, historyText, eventsText] = RAW.split('|')
const T0 = Number(t0Text)
const BASE = Number(baseText)
const price = (cents: string) => (BASE + Number(cents)) / 100
const amount = (thousandths: string) => Number(thousandths) / 1000

const bar = (time: number, [o, h, l, c, v, b]: string[]): Bar => ({ time, open: price(o), high: price(h), low: price(l), close: price(c), volume: amount(v), buyVolume: amount(b) })

export const HISTORY: Bar[] = historyText.split(';').map((row, index) => bar(T0 + index * MINUTE, row.split(',')))

export const SAMPLES: { at: number; bar: Bar }[] = []
let at = Number(atText)
for (const event of eventsText.split(';')) {
  const [dt, minute, ...values] = event.split(',')
  at += Number(dt) * 100
  SAMPLES.push({ at, bar: bar(T0 + Number(minute) * MINUTE, values) })
}

export const RECORDED_AT = SAMPLES[0]?.at ?? T0
