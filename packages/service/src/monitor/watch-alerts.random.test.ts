// SPDX-License-Identifier: AGPL-3.0-only
import { judgeClosed, type AlertDraft, type AlertWatchDraft } from '@katanaview/alerts'
import type { Bar } from '@katanaview/market/datafeed'
import { computeWatchSeries, studyDef } from '@katanaview/market/studies'
import { expect, it } from 'vite-plus/test'
import { CLOSE_GRACE_MS, RETRY_MS } from './bar-stream.ts'
import { bar, MIN, PRICE, rig, T0 } from './test-support.ts'
import type { WatchedAlert } from './watch-alerts.ts'

// 同一段行情，随机插进断线、重启、迟到、推错又改正、补数据失败或缺根：收盘判定的提醒最终响的那几根，必须等于拿完整历史一次算出来的，不多不少。

/** 固定种子：红了照着种子就能重跑。 */
function dice(seed: number) {
  let state = seed * 7919 + 1
  const next = () => (state = (state * 48271) % 2147483647) / 2147483647
  return { next, chance: (rate: number) => next() < rate, pick: (max: number) => Math.floor(next() * max) }
}

const WARM = 40
const LIVE_BARS = 80
const sma = (length: number, offset = 0): AlertWatchDraft['left'] => ({
  kind: 'study',
  layer: 'm',
  study: 'sma',
  inputs: { length, offset },
  plot: 'sma',
})
const RULES: { name: string; draft: Partial<AlertDraft> }[] = [
  { name: '价格上穿 70', draft: {} },
  { name: '价格进入 65–75', draft: { condition: 'enter', price: 65, upper: 75 } },
  { name: '价格高于 72', draft: { condition: 'greater', price: 72 } },
  { name: 'SMA 5 下穿 70', draft: { condition: 'below', watch: { ...PRICE, left: sma(5) } } },
  {
    name: '价格穿过往左平移两根的 SMA 3',
    draft: { condition: 'cross', price: 0, watch: { ...PRICE, right: sma(3, -2) } },
  },
]

/** 拿完整历史一次算出来响哪几根。 */
function expected(alert: WatchedAlert, bars: readonly Bar[]): number[] {
  const line = (series: AlertWatchDraft['left'] | undefined) => {
    if (!series) return { values: bars.map(() => alert.price), ahead: 0 }
    if (series.kind !== 'study') return { values: bars.map((item) => item.close), ahead: 0 }
    return computeWatchSeries(studyDef(series.study)!, bars, series.inputs, series.plot, MIN)!
  }
  const [left, lower] = [line(alert.watch.left), line(alert.watch.right)]
  const { upper } = alert
  const data = {
    times: bars.map((item) => item.time),
    left: left.values,
    lower: lower.values,
    ...(upper === null ? {} : { upper: bars.map(() => upper) }),
  }
  const { hits } = judgeClosed({ ...alert, watch: { ...alert.watch, seen: null, firedBar: null } }, data, {
    end: (time) => time + MIN,
    ahead: Math.max(left.ahead, lower.ahead),
  })
  return hits.map((i) => (bars[i]!.time - T0) / MIN)
}

async function play(seed: number, draft: Partial<AlertDraft>) {
  const { next, chance, pick } = dice(seed)
  let price = 70
  const count = WARM + LIVE_BARS
  const closes = Array.from({ length: count + 8 }, () => {
    price += (70 - price) * 0.15 + (next() - 0.5) * 8
    return Math.round(price * 100) / 100
  })
  const bars = closes.map((close, minute) => bar(minute, close))
  const setup = { now: T0 + WARM * MIN + 500, history: bars.slice(0, WARM) }
  let k = rig(setup)
  await k.create(draft)
  let online = true
  /** 历史接口现在少给的几根：过一阵补齐（比「当作没有成交」的时限短，见 bar-stream.ts 的 ACCEPT_MS）。 */
  const lost = new Map<number, number>()
  const known = (minute: number) => {
    for (let i = 0; i <= minute; i++) k.truth(i, lost.has(i) ? null : closes[i]!)
  }
  for (let minute = WARM; minute < count; minute++) {
    for (const [i, until] of lost) if (minute >= until) lost.delete(i)
    if (chance(0.12)) lost.set(minute - pick(3), minute + 1 + pick(3))
    k.fail(chance(0.15) ? 'HTTP 503' : null)
    known(minute)
    if (chance(0.08)) {
      online = !online
      await k.status(online)
    }
    if (chance(0.05)) {
      // 重启：停几分钟，拿存着的进度接着看。
      k.judge.close()
      minute = Math.min(count - 1, minute + pick(6))
      const store = k.saved
      k = rig({ store, now: T0 + minute * MIN + 700, history: bars.slice(0, minute + 1) })
      online = true
      k.judge.sync()
      await k.settled()
      known(minute)
    }
    for (const second of [2, 9, 17, 26, 33, 41, 50, 58]) {
      // 盘中推来的是乱走的价；偶尔推错，也不一定推到收盘价。
      if (online && chance(0.6)) await k.push(bar(minute, 60 + next() * 20), T0 + minute * MIN + second * 1000)
      // 迟到的上一根。
      if (online && chance(0.04)) await k.push(bar(minute - 1, closes[minute - 1]!), k.now())
      if (chance(0.02)) await k.reset()
      await k.clock(minute, second)
    }
  }
  lost.clear()
  k.fail(null)
  known(count + 7)
  if (!online) await k.status(true)
  for (let time = k.now(); time < T0 + (count + 3) * MIN + CLOSE_GRACE_MS + RETRY_MS; time += 1000) await k.at(time)

  const alert = k.alert() as WatchedAlert
  const upTo = (alert.watch.seen! - T0) / MIN
  const want = expected(alert, bars).filter((minute) => minute <= upTo)
  // 错过的合成一条：头尾是哪根、一共几次都要对得上。
  let at = 0
  const got = k.log().flatMap(({ bar: hit, missed }) => {
    if (!missed) return (at++, [hit])
    const part = want.slice(at, at + missed.count)
    at += missed.count
    const ends = [T0 + part[0]! * MIN, T0 + part.at(-1)! * MIN]
    return ends[0] === missed.from && ends[1] === missed.to ? part : [Number.NaN]
  })
  return { got, want, upTo }
}

for (const { name, draft } of RULES)
  it(`${name}：怎么断、怎么重启，响的那几根都跟一次算出来的一样`, { timeout: 120_000 }, async () => {
    let total = 0
    for (let seed = 1; seed <= 60; seed++) {
      const { got, want, upTo } = await play(seed, draft)
      expect({ seed, bars: got }).toEqual({ seed, bars: want })
      expect(upTo, `种子 ${seed}`).toBeGreaterThanOrEqual(WARM + LIVE_BARS - 1)
      total += want.length
    }
    expect(total).toBeGreaterThan(100)
  })
