// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { computeStudy, studyDef, type Bar } from '@katanaview/chart'
import { BUNDLED_SOURCES, loadPine, type PineBar, type PineVisual } from '@katanaview/pine-wasm'
import { describe, expect, it } from 'vite-plus/test'

// Pine 引擎（wasm）与图表包里现有的 JS 内置指标，在同一份 K 线上逐根对数（#2151）。
// K 线是固定种子的随机游走（5000 根，哪台机器上都是同一份）。两边都有值的位置才比；比了多少个位置、最大差多少都断言。
// 门限在 2026-11-19 量到的最大差上留了余量（RSI 3.6e-14、MACD 三条线最大 1.5e-10、EMA 0）：差得更大说明两边的公式有了分歧，要先查清。

const wasm = readFileSync(new URL('../../../packages/pine-wasm/wasm/pine.wasm', import.meta.url))

function walk(count: number): Bar[] {
  let seed = 20261119
  const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296
  let close = 90000
  return Array.from({ length: count }, (_, index) => {
    const open = close
    close = Math.max(1, open * (1 + (random() - 0.5) * 0.01))
    const high = Math.max(open, close) * (1 + random() * 0.002)
    const low = Math.min(open, close) * (1 - random() * 0.002)
    return { time: 1.7e12 + index * 300_000, open, high, low, close, volume: 100 + random() * 900 }
  })
}

const BARS = walk(5000)
// 指数均线的开头两边取法不同：Pine 的 ta.ema 用前 N 根的简单平均作第一个值，JS 的 ema 从第一根的收盘价起算，
// 后者在开头几百根里偏得很远（MACD 第 25 根差 328，2026-11-19 量），之后每根按 (1 - 2/(N+1)) 衰减，到 500 根时已经到浮点精度。
// 所以 EMA 类的指标比 500 根以后的；RSI 两边都是 Wilder 平滑、同样的第一个值，从头比。
const WARM_UP = 500
const RAW: PineBar[] = BARS.map((bar) => [bar.time, bar.open, bar.high, bar.low, bar.close, bar.volume])

async function runPine(source: string): Promise<PineVisual> {
  const pine = await loadPine(wasm)
  const result = pine.run({ source, bars: RAW, intervalMs: 300_000, ticker: 'SIM1', tick: 0.01 })
  if (!result.ok) throw new Error(JSON.stringify(result))
  return result
}

/** 两条序列在都有值的位置上的最大绝对差、最大相对差，以及比了多少个位置。 */
function compare(got: readonly (number | null)[], want: readonly (number | null)[], from = 0) {
  let absolute = 0
  let relative = 0
  let compared = 0
  got.forEach((value, index) => {
    if (index < from) return
    const expected = want[index]
    if (value === null || expected === null || expected === undefined) return
    const diff = Math.abs(value - expected)
    absolute = Math.max(absolute, diff)
    relative = Math.max(relative, diff / Math.max(1, Math.abs(expected)))
    compared += 1
  })
  return { absolute, relative, compared }
}

const jsPlot = (id: string, key: string, inputs = {}) => {
  const output = computeStudy(studyDef(id)!, BARS, inputs)
  const plot = output.plots.find((item) => item.key === key)
  if (!plot) throw new Error(`${id} 没有 ${key}`)
  return plot.values
}
const pinePlot = (result: PineVisual, title: string) => {
  const plot = result.plots.find((item) => item.title === title)
  if (!plot) throw new Error(`没有 ${title}：${result.plots.map((item) => item.title).join()}`)
  return plot.values
}

describe('Pine 引擎对 JS 内置指标（5000 根随机游走）', () => {
  it('RSI(14)：ta.rsi 与 JS 的 rsi', async () => {
    const pine = await runPine('//@version=6\nindicator("RSI")\nplot(ta.rsi(close, 14), "RSI")\n')
    const result = compare(pinePlot(pine, 'RSI'), jsPlot('rsi', 'rsi'))
    expect(result.compared).toBeGreaterThan(4980)
    expect(result.absolute).toBeLessThan(1e-12) // 量到 3.6e-14（4986 个位置）
  })

  it('MACD(12, 26, 9)：自带的 Pine MACD 与 JS 的 macd，三条线都对', async () => {
    const pine = await runPine(BUNDLED_SOURCES['macd'])
    for (const [title, key] of [
      ['MACD', 'macd'],
      ['Signal', 'signal'],
      ['Histogram', 'hist'],
    ] as const) {
      const result = compare(pinePlot(pine, title), jsPlot('macd', key), WARM_UP)
      expect(result.compared, title).toBe(BARS.length - WARM_UP)
      expect(result.absolute, title).toBeLessThan(1e-9) // 量到最大 1.5e-10（MACD 线）
    }
  })

  it('MACD 改长度（5, 35, 5）真的起作用，跟 JS 的 macd 对得上', async () => {
    // 上游引擎的 ta.macd 忽略三个长度、永远按 12 / 26 / 9 算（packages/pine-wasm/README.md 的本地改动），自带的 MACD 因此改用 ta.ema 拼。
    const pine = await loadPine(wasm)
    const result = pine.run({
      source: BUNDLED_SOURCES['macd'],
      bars: RAW,
      intervalMs: 300_000,
      ticker: 'SIM1',
      tick: 0.01,
      inputs: { fastLength: 5, slowLength: 35, signalLength: 5 },
    })
    if (!result.ok) throw new Error(JSON.stringify(result))
    const js = { fast: 5, slow: 35, signal: 5 }
    const line = compare(pinePlot(result, 'MACD'), jsPlot('macd', 'macd', js), WARM_UP)
    expect(line.compared).toBe(BARS.length - WARM_UP)
    expect(line.absolute).toBeLessThan(1e-9)
    const signal = compare(pinePlot(result, 'Signal'), jsPlot('macd', 'signal', js), WARM_UP)
    expect(signal.absolute).toBeLessThan(1e-9)
    // 跟默认长度的不一样：长度确实传进去了。
    const base = await runPine(BUNDLED_SOURCES['macd'])
    expect(compare(pinePlot(result, 'MACD'), pinePlot(base, 'MACD'), WARM_UP).absolute).toBeGreaterThan(1)
  })

  it('EMA(21)：ta.ema 与 JS 的 ema', async () => {
    const pine = await runPine('//@version=6\nindicator("EMA", overlay=true)\nplot(ta.ema(close, 21), "EMA")\n')
    const result = compare(pinePlot(pine, 'EMA'), jsPlot('ema', 'ema', { length: 21 }), WARM_UP)
    expect(result.compared).toBe(BARS.length - WARM_UP)
    expect(result.absolute).toBe(0) // 两边逐位一样（4500 个位置）
  })
})
