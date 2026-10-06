import { describe, expect, it } from 'vitest'
import type { Bar } from '@katanaview/chart'
import { createSimFeed, loadSimDirectory, type SimClock } from './sim-feed'

const START = Date.UTC(2026, 9, 6, 12, 34, 56, 500)

function manualClock(start: number) {
  let now = start
  const ticks = new Set<() => void>()
  const clock: SimClock = {
    now: () => now,
    every: (_ms, tick) => {
      ticks.add(tick)
      return () => { ticks.delete(tick) }
    },
  }
  return { clock, advance(ms: number) { now += ms; for (const tick of ticks) tick() }, active: () => ticks.size }
}

describe('模拟数据源', () => {
  it('按 Datafeed 接口取历史；不认识的品种报错', async () => {
    const { clock } = manualClock(START)
    const feed = createSimFeed(clock)
    const bars = await feed.getBars({ symbol: 'SIM1USDT.P@sim', interval: 'M5', limit: 10, signal: new AbortController().signal })
    expect(bars).toHaveLength(10)
    await expect(feed.getBars({ symbol: 'BTCUSDT@binance', interval: 'M5', limit: 10, signal: new AbortController().signal })).rejects.toThrow('不是模拟品种')
  })

  it('已经取消的请求不算', async () => {
    const abort = new AbortController()
    abort.abort()
    await expect(createSimFeed(manualClock(START).clock).getBars({ symbol: 'SIM1USDT.P@sim', interval: 'M5', limit: 10, signal: abort.signal })).rejects.toThrow()
  })

  it('实时：订阅时先推当前那根，秒变了就推更新，没变不推；退订后停表', () => {
    const { clock, advance, active } = manualClock(START)
    const received: Bar[] = []
    const statuses: boolean[] = []
    const stop = createSimFeed(clock).subscribeBars({ symbol: 'SIM2USDT.P@sim', interval: 'M1' }, (bar) => received.push(bar), (live) => statuses.push(live))
    expect(statuses).toEqual([true])
    expect(received).toHaveLength(1)
    advance(100)
    expect(received).toHaveLength(1)
    advance(1000)
    expect(received).toHaveLength(2)
    expect(received[1].time).toBe(received[0].time)
    advance(4000)
    expect(received.at(-1)!.time).toBe(received[0].time + 60_000)
    stop()
    expect(active()).toBe(0)
  })

  it('目录：4 个模拟品种，每个都有 24 小时行情；品种里不带模型参数', () => {
    const { instruments, quotes } = loadSimDirectory({ now: () => START })
    expect(instruments.map((item) => item.ref)).toEqual(['SIM1USDT.P@sim', 'SIM2USDT.P@sim', 'SIM3USDT@sim', 'SIM4USDT@sim'])
    expect(instruments.every((item) => !('sim' in item))).toBe(true)
    expect([...quotes.keys()]).toEqual(instruments.map((item) => item.ref))
  })
})
