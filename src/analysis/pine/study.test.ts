// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import type { Bar } from '@katanaview/chart'
import { loadPine } from '@katanaview/pine-wasm'
import { describe, expect, it, vi } from 'vite-plus/test'
import type { ToPineRun } from './protocol'

// Worker 换成同一进程里直接跑 wasm（真引擎、真输出，只是不起 Worker）。
const runs: ToPineRun[] = []
vi.mock('./client', async () => {
  const pine = await loadPine(readFileSync(new URL('../../../packages/pine-wasm/wasm/pine.wasm', import.meta.url)))
  return {
    PINE_RUN_TIMEOUT: 12_000,
    runPine: async (request: Omit<ToPineRun, 'type' | 'id'>) => {
      runs.push({ type: 'run', id: runs.length, ...request })
      await Promise.resolve()
      return { ok: true as const, result: pine.run(request) }
    },
  }
})

// 不隔离的单测进程里别的文件可能已经载入了接真 Worker 的 study：先清模块缓存，保证这里拿到的是接了上面替身的那份。
vi.resetModules()
const { subscribeScripts } = await import('../script/study')
const { backtestPine, barInterval, guessTick, logPine, pineError, pineStudy } = await import('./study')

const bars = (count: number, start = 0): Bar[] =>
  Array.from({ length: count }, (_, index) => {
    const close = 100 + Math.sin((start + index) / 7) * 10
    return {
      time: 1.7e12 + (start + index) * 60_000,
      open: close - 0.5,
      high: close + 1,
      low: close - 1,
      close,
      volume: 10,
    }
  })
const env = { tick: 0.01, visible: null }
const settled = (source: string) => new Promise<void>((resolve) => subscribeScripts([source], resolve))

const RSI =
  '//@version=6\nindicator("相对强弱")\nlength = input.int(14, "长度", minval = 1)\nplot(ta.rsi(close, length), "RSI")\n'

describe('pineStudy', () => {
  it('第一次 compute 交空的并开算，算完通知订阅方；再算就有线了，声明与参数表也交回了', async () => {
    const study = pineStudy(RSI)
    expect(study.overlay).toBe(false) // 引擎交回之前从源码读的初值
    expect(study.inputs).toEqual([])
    const data = bars(300)
    const done = settled(RSI)
    expect(study.compute(data, {}, env).plots).toEqual([])
    await done
    const output = study.compute(data, {}, env)
    expect(output.plots).toHaveLength(1)
    expect(output.plots[0].title).toBe('RSI')
    expect(output.plots[0].values).toHaveLength(300)
    expect(output.plots[0].values.slice(14).every((value) => value !== null)).toBe(true)
    expect(study.title).toBe('相对强弱')
    expect(study.inputs).toEqual([
      expect.objectContaining({ key: 'length', type: 'int', default: 14, label: '长度', min: 1 }),
    ])
  })

  it('同一份 K 线再 compute 不重跑；新来一根重跑，期间先画旧的（补 null）', async () => {
    const study = pineStudy(RSI)
    const before = runs.length
    const data = bars(300)
    study.compute(data, {}, env)
    expect(runs.length).toBe(before)
    const more = bars(301)
    const done = settled(RSI)
    const stale = study.compute(more, {}, env)
    expect(stale.plots[0].values).toHaveLength(301)
    expect(stale.plots[0].values[300]).toBeNull()
    await done
    expect(runs.length).toBe(before + 1)
    expect(study.compute(more, {}, env).plots[0].values[300]).not.toBeNull()
  })

  it('改参数只传跟默认不一样的；改了就重算，结果跟默认的不同', async () => {
    const study = pineStudy(RSI)
    const data = bars(300)
    const defaults = study.compute(data, { length: 14 }, env).plots[0].values
    const before = runs.length
    const done = settled(RSI)
    study.compute(data, { length: 5 }, env)
    await done
    expect(runs.length).toBe(before + 1)
    expect(runs.at(-1)?.inputs).toEqual({ length: 5 })
    const changed = study.compute(data, { length: 5 }, env).plots[0].values
    expect(changed[100]).not.toBe(defaults[100])
    // 没改的（等于默认）什么都不传。
    study.compute(data, { length: 14 }, env)
    expect(runs.length).toBe(before + 1)
  })

  it('写错的脚本：错误带行号，图例读得到；不重复跑', async () => {
    const source = '//@version=6\nindicator("x")\nplot(ta.nope(close))\n'
    const study = pineStudy(source)
    const done = settled(source)
    study.compute(bars(50), {}, env)
    await done
    expect(pineError(source)).toMatch(/^第 3 行：.*ta\.nope/)
    expect(pineError(source)).not.toMatch(/degenview/i)
    const before = runs.length
    expect(study.compute(bars(51), {}, env).plots).toEqual([])
    expect(runs.length).toBe(before)
  })

  it('没有 K 线不开算', () => {
    const before = runs.length
    expect(pineStudy('//@version=6\nindicator("空")\nplot(close)\n').compute([], {}, env).plots).toEqual([])
    expect(runs.length).toBe(before)
  })

  it('同一份源码是同一个定义对象；overlay 的从源码读到初值', () => {
    const source = '//@version=6\nindicator("叠加", overlay = true)\nplot(close)\n'
    expect(pineStudy(source)).toBe(pineStudy(source))
    expect(pineStudy(source).overlay).toBe(true)
  })
})

describe('K 线的时长与最小价位', () => {
  it('时长取相邻开盘时间之差的中位数；不足两根按一分钟', () => {
    expect(barInterval(bars(10))).toBe(60_000)
    expect(barInterval(bars(1))).toBe(60_000)
    const daily = [0, 1, 2, 5, 6, 7, 8].map((day) => ({ ...bars(1)[0], time: day * 86_400_000 }))
    expect(barInterval(daily)).toBe(86_400_000)
  })

  it('月、季、年线的间隔记作 30 天的整数倍，引擎才认得出是月线', () => {
    const day = 86_400_000
    const opens = (step: number) =>
      Array.from({ length: 12 }, (_, i) => ({ ...bars(1)[0], time: Date.UTC(2020, i * step, 1) }))
    expect(barInterval(opens(1))).toBe(30 * day)
    expect(barInterval(opens(3))).toBe(90 * day)
    expect(barInterval(opens(12))).toBe(360 * day)
  })

  it('最小价位：图表给了用它，没给按收盘价的小数位', () => {
    expect(guessTick(bars(5), 0.5)).toBe(0.5)
    expect(guessTick([{ ...bars(1)[0], close: 1.2345 }], 0)).toBeCloseTo(0.0001, 10)
    expect(guessTick([{ ...bars(1)[0], close: 90000 }], 0)).toBe(1)
  })
})

describe('backtestPine', () => {
  const CROSS = [
    '//@version=6',
    'strategy("交叉", initial_capital = 1000)',
    'length = input.int(20, "长度")',
    'avg = ta.sma(close, length)',
    'if ta.crossover(close, avg)',
    '    strategy.entry("多", strategy.long)',
    'if ta.crossunder(close, avg)',
    '    strategy.close("多")',
  ].join('\n')

  it('只按交给它的那段 K 线跑：图上那份跑过别的段也不影响，跑几遍都一样', async () => {
    const span = bars(400)
    const first = await backtestPine(CROSS, {}, span, 0.01)
    const study = pineStudy(CROSS)
    const done = settled(CROSS)
    study.compute(bars(900), {}, env)
    await done
    const again = await backtestPine(CROSS, {}, span, 0.01)
    expect(first.ok && first.strategy.trades.length).toBeGreaterThan(0)
    expect(again).toEqual(first)
  })

  it('换手续费、滑点：引擎真的按新数扣，跟手算的一样；写 0 就是不收', async () => {
    const span = bars(400)
    const run = async (costs: { commission?: number; slippage?: number }) => {
      const reply = await backtestPine(CROSS, {}, span, 0.01, costs)
      if (!reply.ok) throw new Error(reply.error)
      return reply.strategy
    }
    const free = await run({ commission: 0 })
    expect(free).toEqual(await run({}))
    const paid = await run({ commission: 0.1 })
    const closed = free.trades.filter((trade) => trade.exit_price !== null)
    expect(closed.length).toBeGreaterThan(3)
    for (const [at, trade] of closed.entries()) {
      const fee = (trade.entry_price + trade.exit_price!) * trade.quantity * 0.001
      expect(paid.trades[at]!.commission).toBeCloseTo(fee, 6)
      expect(paid.trades[at]!.profit).toBeCloseTo(trade.profit - fee, 6)
    }
    const slipped = await run({ slippage: 5 })
    expect(slipped.trades[0]!.entry_price).toBeCloseTo(free.trades[0]!.entry_price + 0.05, 6)
  })

  it('日志按图层改过的参数跑，跟图上同一组数', async () => {
    const source =
      '//@version=6\nindicator("记数")\nn = input.int(3, "n")\nif barstate.islast\n    log.warning("n={0}", n)\nplot(close)'
    const last = async (params?: Record<string, number>) =>
      (await logPine(source, params, 'SIM1USDT', bars(50))).logs.map((log) => [log.level, log.line, log.message])
    expect(await last()).toEqual([['warning', 5, 'n=3']])
    expect(await last({ n: 9 })).toEqual([['warning', 5, 'n=9']])
  })

  it('图层改过的参数头一次就要用上，那时引擎还没交回参数表', async () => {
    const fresh = `${CROSS}\n// 没编译过`
    const span = bars(400)
    const known = await backtestPine(CROSS, { length: 5 }, span, 0.01)
    const first = await backtestPine(fresh, { length: 5 }, span, 0.01)
    const defaults = await backtestPine(CROSS, {}, span, 0.01)
    if (!known.ok || !first.ok || !defaults.ok) throw new Error('Pine backtest failed')
    expect(first.strategy).toEqual(known.strategy)
    expect(first.script).toEqual({ ...known.script, source: fresh })
    expect(first.strategy).not.toEqual(defaults.strategy)
  })
})

describe('request.security 读其他品种', () => {
  const source = '//@version=6\nindicator("pair")\nplot(request.security("ETHUSDT", "1", close))'

  it('缺的品种取来再算一遍，图上画出它的值', async () => {
    const chart = bars(5)
    const load = vi.fn(async () => chart.map((bar) => [bar.time, 7, 7, 7, 7, 1, bar.time] as const))
    const def = pineStudy(source, { key: 'chart-a', load })
    def.compute(chart, {}, env)
    await settled(source)
    expect(def.compute(chart, {}, env).plots[0]!.values).toEqual([7, 7, 7, 7, 7])
    expect(load).toHaveBeenCalledWith('ETHUSDT', 60, { from: chart[0]!.time, until: chart[4]!.time + 60_000, bars: 5 })
  })

  it('没取到：图例写原因，下一根柱再试', async () => {
    const load = vi.fn(async () => null)
    const def = pineStudy(source, { key: 'chart-b', load })
    def.compute(bars(5), {}, env)
    await settled(source)
    expect(pineError(source)).toContain('ETHUSDT')
    def.compute(bars(6), {}, env)
    await settled(source)
    expect(load).toHaveBeenCalledTimes(2)
  })
})
