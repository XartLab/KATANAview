// SPDX-License-Identifier: GPL-3.0-only
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vite-plus/test'
import { loadPine, type PineBar } from './index'

const wasm = readFileSync(fileURLToPath(new URL('../wasm/pine.wasm', import.meta.url)))

// 固定种子的随机游走：哪台机器上都是同一份 K 线。
function walk(count: number): PineBar[] {
  let seed = 12345
  const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296
  let close = 90000
  return Array.from({ length: count }, (_, index) => {
    const open = close
    close = Math.max(1, open * (1 + (random() - 0.5) * 0.01))
    const high = Math.max(open, close) * (1 + random() * 0.002)
    const low = Math.min(open, close) * (1 - random() * 0.002)
    return [1.7e12 + index * 300_000, open, high, low, close, 100 + random() * 900] as const
  })
}

const BARS = walk(2000)
const CLOSE = BARS.map((bar) => bar[4])
const request = (source: string) => ({ source, bars: BARS, intervalMs: 300_000, ticker: 'SIM1USDT', tick: 0.1 })

// 对数用的另一份实现，照定义直接写（不调仓库里别的指标代码）。
function wilderRsi(close: readonly number[], length: number): (number | null)[] {
  const out: (number | null)[] = Array(close.length).fill(null)
  let gain = 0
  let loss = 0
  for (let index = 1; index < close.length; index++) {
    const change = close[index] - close[index - 1]
    const up = Math.max(change, 0)
    const down = Math.max(-change, 0)
    if (index <= length) {
      gain += up / length
      loss += down / length
    } else {
      gain = (gain * (length - 1) + up) / length
      loss = (loss * (length - 1) + down) / length
    }
    if (index >= length) out[index] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss)
  }
  return out
}

function sma(close: readonly number[], length: number): (number | null)[] {
  return close.map((_, index) =>
    index < length - 1
      ? null
      : close.slice(index - length + 1, index + 1).reduce((sum, value) => sum + value, 0) / length,
  )
}

/** 两条序列在都有值的位置上最大差多少，以及比了多少个位置。 */
function compare(got: readonly (number | null)[], want: readonly (number | null)[]) {
  let worst = 0
  let compared = 0
  got.forEach((value, index) => {
    const expected = want[index]
    if (value === null || expected === null) return
    worst = Math.max(worst, Math.abs(value - expected))
    compared += 1
  })
  return { worst, compared }
}

describe('Pine 引擎（wasm）', () => {
  it('ta.rsi 与 ta.sma 跟照定义写的另一份实现逐根对得上', async () => {
    const pine = await loadPine(wasm)
    const result = pine.run(
      request('//@version=6\nindicator("对数")\nplot(ta.rsi(close, 14), "RSI")\nplot(ta.sma(close, 20), "SMA")\n'),
    )
    if (!result.ok) throw new Error(JSON.stringify(result))
    expect(result.bars).toBe(BARS.length)
    expect(result.plots.map((plot) => plot.title)).toEqual(['RSI', 'SMA'])
    const rsi = compare(result.plots[0].values, wilderRsi(CLOSE, 14))
    expect(rsi.compared).toBeGreaterThan(BARS.length - 20)
    expect(rsi.worst).toBeLessThan(1e-9)
    const average = compare(result.plots[1].values, sma(CLOSE, 20))
    expect(average.compared).toBe(BARS.length - 19)
    expect(average.worst).toBeLessThan(1e-6)
  })

  it('策略脚本出成交与期末权益；指标脚本没有策略报告', async () => {
    const pine = await loadPine(wasm)
    const strategy = pine.run(
      request(
        [
          '//@version=6',
          'strategy("均线交叉", overlay=true, initial_capital=10000, default_qty_type=strategy.percent_of_equity, default_qty_value=10)',
          'fast = ta.sma(close, 10)',
          'slow = ta.sma(close, 30)',
          'if ta.crossover(fast, slow)',
          '    strategy.entry("L", strategy.long)',
          'if ta.crossunder(fast, slow)',
          '    strategy.close("L")',
          'plot(fast)',
          '',
        ].join('\n'),
      ),
    )
    if (!strategy.ok) throw new Error(JSON.stringify(strategy))
    expect(strategy.overlay).toBe(true)
    expect(strategy.strategy?.trades).toBeGreaterThan(5)
    expect(strategy.strategy?.equity_last).toBeGreaterThan(0)
    const indicator = pine.run(request('//@version=6\nindicator("x")\nplot(close)\n'))
    expect(indicator.ok && indicator.strategy).toBeNull()
  })

  it('写错的脚本回诊断，不抛错；引擎接着还能用', async () => {
    const pine = await loadPine(wasm)
    const bad = pine.run(request('//@version=6\nindicator("x")\nplot(ta.nope(close))\n'))
    expect(bad.ok).toBe(false)
    expect(bad.ok ? [] : bad.diagnostics).toEqual([expect.stringContaining('ta.nope')])
    expect(pine.run(request('//@version=6\nindicator("x")\nplot(close)\n')).ok).toBe(true)
  })

  it('自带的 20 个指标都编得过、跑得出线', async () => {
    const pine = await loadPine(wasm)
    const list = pine.bundled()
    expect(list).toHaveLength(20)
    expect(list.map((item) => item.id)).toContain('ichimoku-cloud')
    const failed: string[] = []
    for (const item of list) {
      const result = pine.run(request(item.source))
      if (!result.ok) failed.push(`${item.id}: ${JSON.stringify(result).slice(0, 160)}`)
      else {
        // 画线的看 plot 有没有值；只画标记的（威廉分形）看标记的个数。
        const lines = result.plots.some((plot) => plot.values.some((value) => value !== null))
        if (!lines && result.counts.markers === 0) failed.push(`${item.id}: 什么都没画`)
      }
    }
    expect(failed).toEqual([])
  })

  it('反复跑不涨内存：每次的缓冲都还回去了', async () => {
    const pine = await loadPine(wasm)
    const source = '//@version=6\nindicator("x")\nplot(ta.ema(close, 21))\n'
    for (let round = 0; round < 5; round++) expect(pine.run(request(source)).ok).toBe(true)
    const settled = pine.memoryBytes()
    for (let round = 0; round < 50; round++) expect(pine.run(request(source)).ok).toBe(true)
    expect(pine.memoryBytes()).toBe(settled)
  })
})
