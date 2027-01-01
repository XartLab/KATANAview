// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import { loadSimDirectory } from '@katanaview/market/sim'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../../i18n/i18n'
import type { IntradayDaysState } from './intraday-days-layer'
import { IntradayRunner, type HistoryResult, type RunnerChart } from './intraday-runner'
import type { IntradayView } from './intraday-view'

beforeAll(() => activateLocale('zh-CN'))

// 分时在一张图上的生命周期（K16）：用假图把补历史、作废、数据更新走一遍。
// 柱按 A 股造：上海 9:30 起一天 240 根（上午 120、下午 120）。

const at = (date: string, minute: number) => {
  const clock = minute < 120 ? 9 * 60 + 30 + minute : 13 * 60 + (minute - 120)
  return Date.parse(
    `${date}T${String(Math.floor(clock / 60)).padStart(2, '0')}:${String(clock % 60).padStart(2, '0')}:00+08:00`,
  )
}
const day = (date: string, close = 10): Bar[] =>
  Array.from({ length: 240 }, (_, minute) => ({
    time: at(date, minute),
    open: close,
    high: close,
    low: close,
    close,
    volume: 1,
  }))

const NOW = Date.parse('2026-12-04T15:00:00+08:00')
const stock = loadSimDirectory({ now: () => NOW }).instruments.find((item) => item.ref === '605990.XSHG')!

function setup(initial: Bar[], traded: boolean | null | Promise<boolean | null> = null) {
  let bars = initial
  const calls = { ranges: [] as { from: number; to: number }[], options: 0, legend: [] as (number | null)[] }
  let visible: { from: number; to: number } | null = null
  const chart = {
    mainSeries: () => ({ bars: () => bars }),
    options: () => ({ intervalMs: 60_000 }),
    applyOptions: () => void (calls.options += 1),
    setVisibleLogicalRange: (range: { from: number; to: number }) => {
      visible = range
      calls.ranges.push(range)
    },
    visibleLogicalRange: () => visible,
    panes: () => [],
    element: { clientWidth: 800 },
  } as unknown as RunnerChart
  let view: IntradayView | null = null
  const layers: (IntradayDaysState | null)[] = []
  let finish: (result: HistoryResult) => void = () => {}
  const runner = new IntradayRunner(chart, {
    traded: async () => await traded,
    load: () =>
      new Promise<HistoryResult>((resolve) => {
        finish = resolve
      }),
    publish: (next) => void (view = next),
    current: () => view,
    legendRest: (index) => void calls.legend.push(index),
    layer: () => ({ set: (state) => void layers.push(state) }),
    frame: () => {},
    weekdays: () => ['周日', '周一', '周二', '周三', '周四', '周五', '周六'],
  })
  return {
    runner,
    calls,
    layers,
    view: () => view,
    setBars: (next: Bar[]) => void (bars = next),
    /** 用户拖了图：范围变了，柱数没变。 */
    pan: () => void (visible = { from: 100, to: 300 }),
    finish: (result: HistoryResult) => finish(result),
  }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('补历史中途退出分时', () => {
  it('stop 之后补历史回来不改可见范围、柱距、图例', async () => {
    // 只有 12-04 一天，看 3 日要往前补：补历史挂着时退出分时。
    const env = setup(day('2026-12-04'))
    env.runner.configure({ instrument: stock, wanted: 3, target: null })
    expect(env.view()?.loading).toBe(true)
    env.runner.stop()
    env.setBars([
      ...day('2026-11-30'),
      ...day('2026-12-01'),
      ...day('2026-12-02'),
      ...day('2026-12-03'),
      ...day('2026-12-04'),
    ])
    env.finish({ reach: 'covered', error: null, gone: false, history: true })
    await tick()
    expect(env.calls.ranges).toEqual([])
    expect(env.calls.options).toBe(0)
    expect(env.calls.legend).toEqual([])
  })

  it('没退出时补历史回来照常摆范围（对照）', async () => {
    const env = setup(day('2026-12-04'))
    env.runner.configure({ instrument: stock, wanted: 3, target: null })
    env.setBars([...day('2026-12-01'), ...day('2026-12-02'), ...day('2026-12-03'), ...day('2026-12-04')])
    env.finish({ reach: 'covered', error: null, gone: false, history: true })
    await tick()
    expect(env.calls.ranges).toEqual([{ from: 239.5, to: 959.5 }])
    expect(env.view()?.days.map((item) => item.date)).toEqual(['2026-12-02', '2026-12-03', '2026-12-04'])
  })
})

describe('数据更新重算日读数', () => {
  const bars = () => [...day('2026-12-03', 10), ...day('2026-12-04', 10)]

  it('现价那一分钟变了（柱数、范围都没变）：日涨跌幅跟着变，可见范围不动', async () => {
    const env = setup(bars())
    env.runner.configure({ instrument: stock, wanted: 1, target: null })
    await tick()
    expect(env.view()?.days[0].change).toBeCloseTo(0, 9)
    const ranges = env.calls.ranges.length
    const next = bars()
    next[next.length - 1] = { ...next[next.length - 1], close: 11 }
    env.setBars(next)
    env.runner.refresh()
    expect(env.view()?.days[0].change).toBeCloseTo(0.1, 9)
    expect(env.layers.at(-1)?.days[0].change).toBeCloseTo(0.1, 9)
    expect(env.calls.ranges.length).toBe(ranges)
  })

  it('用户拖过以后来了新柱：不重摆范围，日读数照样重算', async () => {
    const env = setup(bars().slice(0, -1))
    env.runner.configure({ instrument: stock, wanted: 1, target: null })
    await tick()
    env.pan()
    env.runner.rangeChanged(479)
    const ranges = env.calls.ranges.length
    const next = bars()
    next[next.length - 1] = { ...next[next.length - 1], close: 9 }
    env.setBars(next)
    env.runner.rangeChanged(480)
    expect(env.calls.ranges.length).toBe(ranges)
    expect(env.view()?.days[0].change).toBeCloseTo(-0.1, 9)
  })
})

describe('多股对比点到这只没有分钟线的那天', () => {
  const bars = () => [...day('2026-11-30'), ...day('2026-12-01'), ...day('2026-12-02')]
  const pick = async (traded: boolean | null, target: string, exact: boolean) => {
    const env = setup(bars(), traded)
    env.runner.configure({ instrument: stock, wanted: 1, target, exact })
    await tick()
    return env
  }

  it('持续停牌（点的那天晚于最后一根）：写停牌、不摆旧的那天', async () => {
    const env = await pick(false, '2026-12-03', true)
    expect(env.view()?.limit?.title).toContain('停牌')
    expect(env.view()?.days).toEqual([])
    expect(env.calls.ranges).toEqual([])
  })

  it('日线那天有成交：写缺分钟线，不写停牌', async () => {
    const env = await pick(true, '2026-12-03', true)
    expect(env.view()?.limit?.title).toContain('缺分钟线')
    expect(env.view()?.limit?.title).not.toContain('停牌')
  })

  it('查不到日线：写没有分钟线', async () => {
    const env = await pick(null, '2026-12-03', true)
    expect(env.view()?.limit?.title).toContain('没有分钟线')
  })

  it('那天的分钟线后来到了：照常画出来', async () => {
    const env = await pick(null, '2026-12-03', true)
    env.setBars([...bars(), ...day('2026-12-03')])
    env.runner.rangeChanged(960)
    await tick()
    expect(env.view()?.days.map((item) => item.date)).toEqual(['2026-12-03'])
  })

  it('单张图（不精确匹配）照原样：晚于最后一根按最后一天', async () => {
    const env = await pick(false, '2026-12-03', false)
    expect(env.view()?.days.map((item) => item.date)).toEqual(['2026-12-02'])
  })

  it('查原因还没回来：旧的那天已经撤掉、盖着限制态，不留上一天冒充', async () => {
    let answer: (value: boolean | null) => void = () => {}
    const env = setup(bars(), new Promise((resolve) => (answer = resolve)))
    env.runner.configure({ instrument: stock, wanted: 1, target: '2026-12-02', exact: true })
    await tick()
    expect(env.view()?.days.map((item) => item.date)).toEqual(['2026-12-02'])
    env.runner.configure({ instrument: stock, wanted: 1, target: '2026-12-03', exact: true })
    await tick()
    expect(env.view()).toMatchObject({ target: '2026-12-03', days: [], loading: true })
    expect(env.view()?.limit?.title).toContain('12-03')
    expect(env.layers.at(-1)).toBeNull()
    answer(true)
    await tick()
    expect(env.view()?.limit?.title).toContain('缺分钟线')
    expect(env.view()?.loading).toBeFalsy()
  })
})

it('除息日迟到的同日报价同时更新基线与画布，异日报价不能改写历史', () => {
  const env = setup([...day('2026-12-03'), ...day('2026-12-04', 9.69)])
  env.runner.configure({ instrument: stock, wanted: 1, target: null })
  env.runner.setQuote(NOW, 9.5)
  expect(env.view()?.barsBase).toBe(9.5)
  expect(env.layers.at(-1)?.days[0].change).toBeCloseTo(0.02)
  env.runner.setQuote(at('2026-12-07', 0), 8)
  expect(env.view()?.barsBase).toBe(10)
  expect(env.layers.at(-1)?.days[0].prevClose).toBe(10)
})
