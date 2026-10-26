// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { parseScript } from './definition'
import { compileScript, runScript } from './engine'
import {
  AO_SCRIPT,
  BOLLINGER_SCRIPT,
  ENGULFING_SCRIPT,
  HEIKIN_ASHI_SCRIPT,
  PAINT_SCRIPT,
  PIVOTS_SCRIPT,
  RSI_SCRIPT,
  SESSIONS_SCRIPT,
} from './golden-scripts'
import { BAR_FIELDS } from './protocol'

beforeAll(() => activateLocale('zh-CN'))

function pack(closes: number[]): Float64Array {
  const out = new Float64Array(closes.length * BAR_FIELDS)
  closes.forEach((close, index) => out.set([index * 60_000, close, close, close, close, 1], index * BAR_FIELDS))
  return out
}

/** 每根 [开, 高, 低, 收]。 */
function packBars(bars: number[][]): Float64Array {
  const out = new Float64Array(bars.length * BAR_FIELDS)
  bars.forEach(([open, high, low, close], index) =>
    out.set([index * 60_000, open, high, low, close, 1], index * BAR_FIELDS),
  )
  return out
}

async function runBars(script: object, bars: number[][], inputs: number[]) {
  const check = parseScript(JSON.stringify(script))
  if (!check.ok) throw new Error(check.problems.join('; '))
  const compiled = await compileScript(check.definition.source)
  if (!compiled.ok) throw new Error(compiled.error)
  return runScript(compiled.module, packBars(bars), check.definition.outputs.length, Float64Array.from(inputs)).outputs
}

async function run(script: object, closes: number[], inputs: number[]) {
  const check = parseScript(JSON.stringify(script))
  if (!check.ok) throw new Error(check.problems.join('; '))
  const compiled = await compileScript(check.definition.source)
  if (!compiled.ok) throw new Error(compiled.error)
  return runScript(compiled.module, pack(closes), check.definition.outputs.length, Float64Array.from(inputs)).outputs
}

describe('金样例脚本', () => {
  it('布林带：中轨是简单均线，上下轨对称地离中轨倍数个标准差；不够一个周期的那几根是空', async () => {
    const [upper, basis, lower] = await run(BOLLINGER_SCRIPT, [1, 3, 1, 3], [2, 1])
    expect(Number.isNaN(upper[0])).toBe(true)
    expect(Array.from(basis.slice(1))).toEqual([2, 2, 2])
    // 1、3 的总体标准差是 1。
    expect(Array.from(upper.slice(1))).toEqual([3, 3, 3])
    expect(Array.from(lower.slice(1))).toEqual([1, 1, 1])
  })

  it('RSI：一路上涨是 100，涨跌各半是 50；头 length 根是空', async () => {
    const [rising] = await run(RSI_SCRIPT, [1, 2, 3, 4, 5], [2, 30, 70])
    expect(Number.isNaN(rising[0]) && Number.isNaN(rising[1])).toBe(true)
    expect(Array.from(rising.slice(2))).toEqual([100, 100, 100])
    const [flat] = await run(RSI_SCRIPT, [1, 2, 1], [2, 30, 70])
    expect(flat[2]).toBe(50)
  })

  it('AO：5 根减 34 根中价均线；隐藏槽在比上一根高时是 1，否则 0；头 34 根没有 AO，头 35 根没有方向', async () => {
    // 先加速上涨（AO 逐根变大），再一路暴跌（AO 逐根变小）。
    const closes = [
      ...Array.from({ length: 40 }, (_, i) => i * i),
      ...Array.from({ length: 10 }, (_, i) => 1521 - i * 300),
    ]
    const [ao, rising] = await run(AO_SCRIPT, closes, [])
    expect(Number.isNaN(ao[32]) && Number.isFinite(ao[33])).toBe(true)
    // 收盘价相同时中价就是收盘价：第 33 根的 AO 是 5 根与 34 根均线之差。
    const mean = (from: number, to: number) => closes.slice(from, to).reduce((a, b) => a + b, 0) / (to - from)
    expect(ao[33]).toBeCloseTo(mean(29, 34) - mean(0, 34), 6)
    expect(Number.isNaN(rising[33])).toBe(true)
    expect(Array.from(rising.slice(34, 40))).toEqual([1, 1, 1, 1, 1, 1])
    expect(rising[49]).toBe(0)
  })

  it('吞没：看涨在包住前一根阴线的阳线上写低点，看跌在包住前一根阳线的阴线上写高点；没包住的不写', async () => {
    const [bull, bear] = await runBars(
      ENGULFING_SCRIPT,
      [
        [10, 11, 8, 9], // 阴
        [8.5, 12, 8, 11], // 阳，包住 9..10：看涨吞没，低点 8
        [11, 13, 10, 12], // 阳
        [12.5, 14, 9, 9.5], // 阴，包住 11..12：看跌吞没，高点 14
        [9.5, 10, 9, 9.8], // 阳，没包住前一根
      ],
      [],
    )
    expect(Array.from(bull).map((v) => (Number.isNaN(v) ? null : v))).toEqual([null, 8, null, null, null])
    expect(Array.from(bear).map((v) => (Number.isNaN(v) ? null : v))).toEqual([null, null, null, 14, null])
  })

  it('枢轴：高点比左右各 length 根都高才是枢轴高点，在确认的那一根（右边第 length 根）上写它的价格；平的不算', async () => {
    const highs = [1, 2, 5, 2, 1, 2, 2, 2, 1]
    const lows = highs.map((v) => v - 1)
    const bars = highs.map((high, index) => [high, high, lows[index], high])
    const [pivotHigh, pivotLow] = await runBars(PIVOTS_SCRIPT, bars, [2])
    // 第 2 根（高点 5）右边两根都低，确认在第 4 根；第 6 根（2）左右有等高的，不算。
    expect(Array.from(pivotHigh).map((v) => (Number.isNaN(v) ? null : v))).toEqual([
      null,
      null,
      null,
      null,
      5,
      null,
      null,
      null,
      null,
    ])
    // 第 4 根（低点 0）是低点，确认在第 6 根；它左边的 1、2、3 根低点都更高。
    expect(Array.from(pivotLow).map((v) => (Number.isNaN(v) ? null : v))).toEqual([
      null,
      null,
      null,
      null,
      null,
      null,
      0,
      null,
      null,
    ])
  })

  it('时段：UTC 0 到 8 点下标 0、8 到 13 点 1、13 到 21 点 2，21 点之后空', async () => {
    const hours = [0, 7, 8, 12, 13, 20, 21, 23]
    const out = new Float64Array(hours.length * BAR_FIELDS)
    hours.forEach((hour, index) => out.set([(24 * 5 + hour) * 3_600_000 + 59_000, 1, 1, 1, 1, 1], index * BAR_FIELDS))
    const check = parseScript(JSON.stringify(SESSIONS_SCRIPT))
    if (!check.ok) throw new Error(check.problems.join('; '))
    const compiled = await compileScript(check.definition.source)
    if (!compiled.ok) throw new Error(compiled.error)
    const [session] = runScript(compiled.module, out, 1, new Float64Array()).outputs
    expect(Array.from(session).map((v) => (Number.isNaN(v) ? null : v))).toEqual([0, 0, 1, 1, 2, 2, null, null])
  })

  it('涂色：收在 20 根均线之上 0、之下 1，正好相等和不够 20 根不写', async () => {
    const closes = [...Array.from({ length: 19 }, () => 10), 10, 12, 8, 10]
    const [paint] = await run(PAINT_SCRIPT, closes, [])
    const cells = Array.from(paint).map((v) => (Number.isNaN(v) ? null : v))
    expect(cells.slice(0, 19)).toEqual(Array.from({ length: 19 }, () => null))
    // 第 20 根：10 等于均线，不写；第 21 根 12 在均线之上；第 22 根 8 在均线之下；第 23 根 10 与均线（约 10）几乎相等：只看之上或之下。
    expect(cells[19]).toBeNull()
    expect(cells[20]).toBe(0)
    expect(cells[21]).toBe(1)
  })

  it('平均 K 线：按公式逐根算（第一根开用 (开+收)/2），高低把平均开收包进去', async () => {
    const bars = [
      [10, 14, 8, 16],
      [12, 13, 9, 10],
      [10, 20, 10, 18],
    ]
    const [close, open, high, low] = await runBars(HEIKIN_ASHI_SCRIPT, bars, [])
    const haClose = [12, 11, 14.5]
    const haOpen = [13, 12.5, 11.75]
    expect(Array.from(close)).toEqual(haClose)
    expect(Array.from(open)).toEqual(haOpen)
    expect(Array.from(high)).toEqual([14, 13, 20])
    expect(Array.from(low)).toEqual([8, 9, 10])
  })
})
