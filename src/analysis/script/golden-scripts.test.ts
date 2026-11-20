// SPDX-License-Identifier: AGPL-3.0-only
import { computeStudy, studyDef, type Bar } from '@katanaview/chart'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { parseScript } from './definition'
import { compileScript, runScript } from '@katanaview/script/engine'
import {
  AO_SCRIPT,
  BOLLINGER_SCRIPT,
  DEMAND_ZONES_SCRIPT,
  ENGULFING_SCRIPT,
  HEIKIN_ASHI_SCRIPT,
  OPENING_RANGE_OPACITY,
  OPENING_RANGE_SCRIPT,
  PAINT_SCRIPT,
  PIVOTS_SCRIPT,
  RSI_SCRIPT,
  SESSIONS_SCRIPT,
  ZIGZAG_SCRIPT,
} from './golden-scripts'
import { BAR_FIELDS, type ScriptObject } from './protocol'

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

/** 确定的伪随机行情：每根 [开, 高, 低, 收]，时间从 start 起每 step 毫秒一根。 */
function walk(count: number, start: number, step: number, seed: number): Bar[] {
  let state = seed
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 2 ** 32
  }
  let price = 100
  return Array.from({ length: count }, (_, index) => {
    const open = price
    const close = open + (random() - 0.5) * 2
    price = close
    return {
      time: start + index * step,
      open,
      high: Math.max(open, close) + random() * 0.6,
      low: Math.min(open, close) - random() * 0.6,
      close,
      volume: 1,
    }
  })
}

async function runObjects(script: object, bars: readonly Bar[], inputs: number[] = []) {
  const check = parseScript(JSON.stringify(script))
  if (!check.ok) throw new Error(check.problems.join('; '))
  const compiled = await compileScript(check.definition.source)
  if (!compiled.ok) throw new Error(compiled.error)
  const packed = new Float64Array(bars.length * BAR_FIELDS)
  bars.forEach((bar, index) =>
    packed.set([bar.time, bar.open, bar.high, bar.low, bar.close, bar.volume], index * BAR_FIELDS),
  )
  const kinds = (check.definition.objects ?? []).map((object) => object.kind)
  return runScript(compiled.module, packed, check.definition.outputs.length, Float64Array.from(inputs), kinds)
}

describe('金样例脚本：跨根对象', () => {
  it('开盘区间框：上下沿、左沿等于内置 IB 的 IBH、IBL 与会话第一根；右端是越过的那一根，没越过的到那天最后一根', async () => {
    // 22:30 起的 1 分钟行情，跨 4 个 UTC 日（第一天只有 90 根）。
    const bars = walk(90 + 2 * 1440 + 300, Date.UTC(2026, 9, 5, 22, 30), 60_000, 7)
    const [rects] = (await runObjects(OPENING_RANGE_SCRIPT, bars)).objects
    // IB：同一组 K 线、60 分钟、按 UTC 日；不要延伸线时每个会话三条线（IBH、IBL、IBM）。
    const lines = computeStudy(studyDef('initial-balance')!, bars, { extensions: false, days: 0 }).marks?.lines ?? []
    expect(lines).toHaveLength(12)
    expect(rects).toHaveLength(4)
    const day = 86_400_000
    rects.forEach((rect, session) => {
      const [high, low] = [lines[session * 3], lines[session * 3 + 1]]
      expect(rect.fromPrice, `第 ${session} 个会话的上沿`).toBe(high.price)
      expect(rect.toPrice, `第 ${session} 个会话的下沿`).toBe(low.price)
      expect(rect.from).toBe(high.from)
      // 右端：区间之后第一根收盘越过上下沿的那一根；一直没越过，不是最后一个会话的画到那天的最后一根，最后一个会话画到图的右边。
      const last = high.to ?? bars.length - 1
      const after = bars.findIndex((bar, at) => at > rect.from && bar.time >= bars[rect.from].time + 3_600_000)
      const broken = bars.findIndex(
        (bar, at) => at >= after && at <= last && (bar.close > high.price || bar.close < low.price),
      )
      const expected = broken >= 0 ? broken : high.to === null ? null : last
      expect(rect.stop, `第 ${session} 个会话的右端`).toBe(expected)
      expect(Math.floor(bars[rect.from].time / day)).toBe(Math.floor(bars[last].time / day))
    })
    // 样本要有意义：越过的和没越过的会话都有，框不是一个点。
    expect(rects.some((rect) => rect.stop !== null && rect.stop < bars.length - 1)).toBe(true)
    expect(rects.every((rect) => rect.fromPrice > rect.toPrice)).toBe(true)
  })

  it('之字转向：每个拐点就是枢轴金样例标出的枢轴（同参数），同方向的相邻枢轴只留更极端的；最后一段是从最后一个拐点到最新一根的虚线段', async () => {
    const length = 5
    const bars = walk(600, Date.UTC(2026, 9, 8), 300_000, 11)
    // 枢轴金样例：值写在确认的那一根（枢轴右边第 length 根），枢轴本身在 offset -length 的位置。
    const [pivotHigh, pivotLow] = (await runObjects(PIVOTS_SCRIPT, bars, [length])).outputs
    const pivots: { at: number; kind: 1 | -1; price: number }[] = []
    pivotHigh.forEach((price, confirm) => {
      if (Number.isFinite(price)) pivots.push({ at: confirm - length, kind: 1, price })
    })
    pivotLow.forEach((price, confirm) => {
      if (Number.isFinite(price)) pivots.push({ at: confirm - length, kind: -1, price })
    })
    pivots.sort((a, b) => a.at - b.at || b.kind - a.kind)
    expect(pivots.length).toBeGreaterThan(20)
    // 按定义另算的之字：高低交替，同方向只留更极端的。
    const expected: typeof pivots = []
    for (const pivot of pivots) {
      const last = expected[expected.length - 1]
      if (!last || last.kind !== pivot.kind) expected.push(pivot)
      else if (pivot.kind === 1 ? pivot.price > last.price : pivot.price < last.price)
        expected[expected.length - 1] = pivot
    }
    expect(expected.length).toBeLessThan(pivots.length)

    const [swings, latest] = (await runObjects(ZIGZAG_SCRIPT, bars, [length])).objects
    const vertices = swings.length > 0 ? [swings[0].from, ...swings.map((swing) => swing.to)] : []
    expect(swings).toHaveLength(expected.length - 1)
    expect(vertices).toEqual(expected.map((pivot) => pivot.at))
    swings.forEach((swing, index) => {
      expect(swing.fromPrice).toBe(expected[index].price)
      expect(swing.toPrice).toBe(expected[index + 1].price)
      expect(swing.stop).toBeNull()
    })
    // 端点落在枢轴那一根的高点（低点）上，每个拐点都在枢轴金样例的枢轴里。
    for (const vertex of expected) {
      expect(vertex.price).toBe(vertex.kind === 1 ? bars[vertex.at].high : bars[vertex.at].low)
      expect(pivots).toContainEqual(vertex)
    }
    // 最新一段：同一个 id 每根都改，最后停在最新一根的收盘。
    const end = expected[expected.length - 1]
    expect(latest).toEqual([
      {
        id: 0,
        from: end.at,
        fromPrice: end.price,
        to: bars.length - 1,
        toPrice: bars[bars.length - 1].close,
        stop: null,
      },
    ])
  })

  it('供需框：阳线收盘高于前三根最高就把前一根的实体建成需求框；之后收盘跌破下沿就 remove', async () => {
    const bars: Bar[] = [
      [10, 11, 9, 10.5],
      [10.5, 11, 10, 10.2],
      [10.2, 10.8, 10, 10.6],
      [10.6, 11, 10.4, 10.5], // 实体 10.5 到 10.6
      [10.5, 12, 10.4, 11.8], // 阳线，收盘高于前三根最高（11）：建框（第 3 根的实体）
      [11.8, 12.5, 11.5, 12], // 收盘 12 没高过前三根最高 12.5：不建
      [12, 12.2, 10, 10.1], // 收盘 10.1 跌破 10.5：框熄灭
      [10.1, 13, 10, 12.9], // 阳线，收盘高于前三根最高（12.5）：建框（第 6 根的实体 10.1 到 12）
    ].map(([open, high, low, close], index) => ({ time: index * 300_000, open, high, low, close, volume: 1 }))
    const [zones] = (await runObjects(DEMAND_ZONES_SCRIPT, bars)).objects
    // 只剩第二个框（id 1）：第一个（id 0）建了又被删。
    expect(zones).toEqual<ScriptObject[]>([{ id: 1, from: 6, fromPrice: 12, to: 6, toPrice: 10.1, stop: null }])
    // 把前 7 根单独跑：第一个框还在，而且是第 3 根的实体。
    const [early] = (await runObjects(DEMAND_ZONES_SCRIPT, bars.slice(0, 6))).objects
    expect(early).toEqual<ScriptObject[]>([{ id: 0, from: 3, fromPrice: 10.6, to: 3, toPrice: 10.5, stop: null }])
  })

  it('三个脚本的声明合规；开盘区间框没写不透明度，读出来是 e2e 用的那个默认值', () => {
    for (const script of [OPENING_RANGE_SCRIPT, ZIGZAG_SCRIPT, DEMAND_ZONES_SCRIPT])
      expect(parseScript(JSON.stringify(script)).ok, script.title).toBe(true)
    const range = parseScript(JSON.stringify(OPENING_RANGE_SCRIPT))
    expect(range.ok && range.definition.objects?.[0].opacity).toBe(OPENING_RANGE_OPACITY)
  })
})
