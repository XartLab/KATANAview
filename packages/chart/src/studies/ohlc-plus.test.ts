// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { PRICE_VOLUME, type Bar } from '../model/types'
import { computeStudy, studyDef } from './registry'
import type { MarkEdge, StudyInputs } from './types'

const DAY = 86_400_000
const HOUR = 3_600_000
// 1970-01-05 是周一（UTC），从 epoch 起第 4 天。
const MONDAY = 4

/** 第 day 天第 hour 点的一根柱；levels 给了就带价位明细（[价位, 成交量]，量全算主动买）。 */
const bar = (
  day: number,
  hour: number,
  [open, high, low, close]: readonly [number, number, number, number],
  volume: number,
  levels?: readonly (readonly [number, number])[],
): Bar => {
  const result: Bar = { time: day * DAY + hour * HOUR, open, high, low, close, volume }
  if (levels) {
    const rows = new Float64Array(levels.length * PRICE_VOLUME.stride)
    levels.forEach(([price, size], index) => rows.set([price, size, 1, size, 0], index * PRICE_VOLUME.stride))
    result.priceVolumes = rows
  }
  return result
}

// 上月（1969-12-31，周三）一根；前日（1970-01-04，周日，跟上一根同在 1969-12-29 起的那一周）一根；当日（周一）两根。
// 当日两根带价位明细：合起来 104:5、110:15、115:10、118:30、125:10。
const BARS = [
  bar(-1, 0, [100, 110, 95, 105], 10),
  bar(MONDAY - 1, 0, [106, 112, 100, 108], 20),
  bar(MONDAY, 0, [108, 120, 104, 118], 30, [
    [104, 5],
    [110, 15],
    [118, 10],
  ]),
  bar(MONDAY, 1, [118, 125, 115, 120], 40, [
    [115, 10],
    [118, 20],
    [125, 10],
  ]),
]

const run = (bars: readonly Bar[], inputs: StudyInputs = {}, tick = 1) => {
  const def = studyDef('ohlc-plus')!
  return computeStudy(def, bars, inputs, { tick, visible: null })
}

/** 价格轴上的标签：线名 → 价位。 */
const priceOf = (edges: readonly MarkEdge[] | undefined) =>
  Object.fromEntries((edges ?? []).map((edge) => [edge.text, edge.price]))

const PREFIXES = ['d', 'p', 'w', 'pw', 'm', 'pm', 'c']
const KINDS = ['Open', 'High', 'Low', 'Close', 'EQ', 'POC', 'VWAP', 'VAH', 'VAL']
const only = (keys: readonly string[]): StudyInputs => {
  const inputs: StudyInputs = {}
  for (const prefix of PREFIXES) for (const kind of KINDS) inputs[`${prefix}${kind}On`] = false
  for (const key of keys) inputs[`${key}On`] = true
  return inputs
}

describe('OHLC 增强', () => {
  it('默认只开当日开盘与前日 POC（ATAS 的初值）；前日没有价位明细，前日 POC 不画', () => {
    const output = run(BARS)
    const edges = output.marks!.edges!
    expect(edges.map((edge) => edge.text)).toEqual(['dOpen'])
    expect(edges[0]).toMatchObject({ price: 108, color: '#ffa500', axis: true })
    // 画到当前柱：从最新一根画到右边
    expect(output.marks!.lines).toEqual([{ from: 3, to: null, price: 108, color: '#ffa500', width: 1 }])
  })

  it('从前一日的价位明细画默认的前日 POC', () => {
    const previous = bar(MONDAY - 1, 0, [106, 112, 100, 108], 20, [
      [106, 15],
      [112, 5],
    ])
    expect(priceOf(run([previous, ...BARS.slice(2)]).marks?.edges)).toEqual({ dOpen: 108, pPOC: 106 })
  })

  it('七个时段的开、高、低、收、中点与 VWAP 跟手算一致', () => {
    const keys = PREFIXES.flatMap((prefix) =>
      ['Open', 'High', 'Low', 'Close', 'EQ', 'VWAP'].map((k) => `${prefix}${k}`),
    )
    const price = priceOf(run(BARS, only(keys)).marks!.edges)
    // 当日 = 本周（周一那两根）
    for (const prefix of ['d', 'w'])
      expect([price[`${prefix}Open`], price[`${prefix}High`], price[`${prefix}Low`], price[`${prefix}Close`]]).toEqual([
        108, 125, 104, 120,
      ])
    expect(price.dEQ).toBe(114.5)
    expect(price.dVWAP).toBeCloseTo((114 * 30 + 120 * 40) / 70, 10)
    // 前日：周日那一根
    expect([price.pOpen, price.pHigh, price.pLow, price.pClose, price.pEQ]).toEqual([106, 112, 100, 108, 106])
    expect(price.pVWAP).toBeCloseTo((112 + 100 + 108) / 3, 10)
    // 上周：上月那根加周日那根
    expect([price.pwOpen, price.pwHigh, price.pwLow, price.pwClose, price.pwEQ]).toEqual([100, 112, 95, 108, 103.5])
    // 本月：一月的三根；上月：十二月那一根
    expect([price.mOpen, price.mHigh, price.mLow, price.mClose, price.mEQ]).toEqual([106, 125, 100, 120, 112.5])
    expect([price.pmOpen, price.pmHigh, price.pmLow, price.pmClose]).toEqual([100, 110, 95, 105])
    // 全部 K 线
    expect([price.cOpen, price.cHigh, price.cLow, price.cClose, price.cEQ]).toEqual([100, 125, 95, 120, 110])
    expect(price.cVWAP).toBeCloseTo(
      (((110 + 95 + 105) / 3) * 10 + ((112 + 100 + 108) / 3) * 20 + 114 * 30 + 120 * 40) / 100,
      10,
    )
  })

  it('POC、VAH、VAL 从价位明细算：价值区 70% 时 115–125，50% 时 118–125', () => {
    const levels = only(['dPOC', 'dVAH', 'dVAL', 'pPOC'])
    const wide = priceOf(run(BARS, levels).marks!.edges)
    expect([wide.dPOC, wide.dVAH, wide.dVAL]).toEqual([118, 125, 115])
    // 前日那根没有价位明细：不画
    expect(wide.pPOC).toBeUndefined()
    const narrow = priceOf(run(BARS, { ...levels, valueArea: 50 }).marks!.edges)
    expect([narrow.dPOC, narrow.dVAH, narrow.dVAL]).toEqual([118, 125, 118])
  })

  it('满宽从第一根画；不画线只留名字；关掉价格就不在价格轴上标', () => {
    expect(run(BARS, { lineType: 'full' }).marks!.lines![0]).toMatchObject({ from: 0, to: null })
    const none = run(BARS, { lineType: 'none', showPrice: false })
    expect(none.marks!.lines).toEqual([])
    expect(none.marks!.edges!.map((edge) => [edge.text, edge.axis])).toEqual([['dOpen', false]])
  })

  it('不知道最小价位、柱里也没有价位明细时不画 POC 与价值区，其余照画', () => {
    const plain = BARS.map(({ priceVolumes: _, ...rest }) => rest)
    const price = priceOf(run(plain, only(['dOpen', 'dPOC', 'dVAH', 'dVAL']), 0).marks!.edges)
    expect(price).toEqual({ dOpen: 108 })
  })

  it('hides the previous-month level when the final weekly bar crosses into March', () => {
    const january = bar(30, 0, [100, 110, 95, 105], 10)
    const finalWeek = { ...bar(53, 0, [106, 112, 100, 108], 20), lastTime: 60 * DAY }
    const price = priceOf(run([january, finalWeek], only(['pmOpen'])).marks!.edges)
    expect(price.pmOpen).toBeUndefined()
  })

  it('K 线里没有前一段时，前日、上周、上月不画；没有 K 线时什么都不画', () => {
    const today = BARS.slice(2)
    const price = priceOf(run(today, only(['pOpen', 'pwOpen', 'pmOpen', 'dOpen'])).marks!.edges)
    expect(price).toEqual({ dOpen: 108 })
    expect(run([], only(['dOpen'])).marks).toBeUndefined()
  })
})
