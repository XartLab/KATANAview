// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar, PriceLimitSpan, StudyMarket } from '../model/types'
import golden from './fixtures/tsp-limit-signals.json'
import { LIMIT_BOARD, limitDays, limitPricesOf, type LimitKind } from './limit-board'
import { computeStudy } from './registry'
import { localizeOutput } from './study-labels'

// 金样例：fixtures/tsp-limit-signals.json 由 tick-stock-panel@ee36b0f 的 compute_limit_signals 真跑出来
// （主板连板与停牌缺日、炸板、两连跌停、翘板、地天板、天地板、主板 *ST 2026-07-06 5% → 10%、创业板 2020-08-24 改制前后、
// 创业板 ST 改制前 5%、科创板、北交所上市首日与 30%、主板注册制新股前 5 个交易日）。
// 规则表（StudyMarket.priceLimits）按各根的 percent 拼：percent 是 TSP 这一天用的涨跌幅，市场包的规则表跟它对得上由应用的对拍测试守。

type Case = (typeof golden.cases)[number]

const DAY = 86_400_000

const barsOf = (sample: Case): Bar[] =>
  sample.bars.map((row) => ({
    time: Date.parse(`${row.date}T00:00:00Z`),
    open: row.open,
    high: row.high,
    low: row.low,
    close: row.close,
    volume: 0,
  }))

/** 把逐根的涨跌幅并成段（相邻同值的并一段）。 */
function spansOf(sample: Case): PriceLimitSpan[] {
  const spans: PriceLimitSpan[] = []
  for (const row of sample.expected)
    if (spans.length === 0 || spans.at(-1)!.percent !== row.percent)
      spans.push({ from: spans.length === 0 ? null : row.date, percent: row.percent })
  return spans
}

const marketOf = (sample: Case): StudyMarket => ({
  priceLimitPercent: sample.expected.at(-1)!.percent,
  timeZone: 'Asia/Shanghai',
  tradingSessions: [],
  tickSize: 0.01,
  priceLimits: spansOf(sample),
})

/** TSP 的几个布尔信号 → 我们一根一个的 kind（同一根几样都成立时，地天 / 天地 > 涨停 / 跌停 > 炸板 > 翘板）。 */
function kindOf(row: Case['expected'][number]): LimitKind | null {
  if (row.floorToCeiling) return 'floorToCeiling'
  if (row.ceilingToFloor) return 'ceilingToFloor'
  if (row.limitUp) return 'limitUp'
  if (row.limitDown) return 'limitDown'
  if (row.broken) return 'broken'
  if (row.recovery) return 'recovery'
  return null
}

describe('涨跌停判定对 TSP 金样例', () => {
  for (const sample of golden.cases)
    it(`${sample.name}：${sample.note}`, () => {
      const days = limitDays(barsOf(sample), marketOf(sample))
      expect(days).toHaveLength(sample.expected.length)
      days.forEach((day, index) => {
        const row = sample.expected[index]
        const at = `${row.date}`
        // TSP 的判定价 = 生效价 ∓ 0.005：加回去就是涨跌停价。
        expect(day.up, at).toBe(row.limitUpPrice === null ? null : Number((row.limitUpPrice + 0.005).toFixed(2)))
        expect(day.down, at).toBe(row.limitDownPrice === null ? null : Number((row.limitDownPrice - 0.005).toFixed(2)))
        expect(day.ups, at).toBe(row.ups)
        expect(day.downs, at).toBe(row.downs)
        expect(day.kind, at).toBe(kindOf(row))
      })
    })

  it('金样例覆盖了每一种标记', () => {
    const kinds = new Set(golden.cases.flatMap((sample) => sample.expected.map(kindOf)))
    for (const kind of ['limitUp', 'limitDown', 'broken', 'recovery', 'floorToCeiling', 'ceilingToFloor'])
      expect(kinds.has(kind as LimitKind), kind).toBe(true)
  })
})

describe('涨跌停价取整', () => {
  it('整数价位四舍五入：前收 13.31 × 1.1 = 14.641 → 14.64；× 0.9 = 11.979 → 11.98', () => {
    expect(limitPricesOf(13.31, 10, 0.01)).toEqual({ up: 14.64, down: 11.98 })
  })
  it('离前收不足一个价位按一个价位：前收 0.05、5% 只有 0.0025 → 涨停 0.06、跌停 0.04', () => {
    expect(limitPricesOf(0.05, 5, 0.01)).toEqual({ up: 0.06, down: 0.04 })
  })
})

describe('limit-board 指标', () => {
  const sample = golden.cases.find((item) => item.name === 'main-board-streak')!
  const bars = barsOf(sample)
  const env = (patch = {}) => ({
    tick: 0.01,
    visible: null,
    colors: { up: '#ff0000', down: '#00ff00' },
    intervalMs: DAY,
    market: marketOf(sample),
    ...patch,
  })

  it('日 K：每个事件一个标签，涨的在上、跌的在下，颜色跟图的涨跌色（红涨绿跌）', () => {
    const out = computeStudy(LIMIT_BOARD, bars, {}, env())
    const shapes = out.marks!.shapes!
    expect(shapes.map((shape) => [shape.index, shape.position, shape.shape, shape.text, shape.color])).toEqual([
      [1, 'above', 'label', 'Limit up', '#ff0000'],
      [2, 'above', 'label', '2 boards', '#ff0000'],
      [3, 'above', 'label', '3 boards', '#ff0000'],
      [4, 'above', 'label', 'Broken', '#ff0000'],
      [5, 'below', 'label', 'Limit down', '#00ff00'],
      [6, 'below', 'label', '2 limit-downs', '#00ff00'],
      [7, 'below', 'label', 'Pried', '#00ff00'],
    ])
    // 停牌两天后的一字板仍是第 3 板。
    expect(shapes[2].localized!.text!.values).toEqual({ n: 3 })
    expect(shapes[2].value).toBe(bars[3].high)
  })

  it('绿涨红跌时颜色跟着换', () => {
    const out = computeStudy(LIMIT_BOARD, bars, {}, env({ colors: { up: '#00ff00', down: '#ff0000' } }))
    expect(out.marks!.shapes![0].color).toBe('#00ff00')
    expect(out.marks!.shapes![4].color).toBe('#ff0000')
  })

  it('悬停说明写判定价与第几板；宿主给了翻译就换成当前语言', () => {
    const out = computeStudy(LIMIT_BOARD, bars, {}, env())
    expect(out.marks!.shapes![2].tooltip!.split('\n')).toEqual([
      'Limit up · board 3',
      'Limit up 13.31 (close ≥ 13.305)',
      'Limit down 10.89 (close ≤ 10.895) · ±10%',
      'High 13.31 · low 13.31 · close 13.31',
    ])
    const zh: Record<string, string> = {
      'study.limit-board.text.boards': '{n}板',
      'study.limit-board.text.verdictUp': '涨停 · 第 {n} 板',
      'study.limit-board.text.upPrice': '涨停价 {price}（收盘 ≥ {at}）',
      'study.limit-board.text.downPrice': '跌停价 {price}（收盘 ≤ {at}）· ±{percent}%',
    }
    const labels = (key: string, values?: Readonly<Record<string, string | number>>) =>
      zh[key]?.replace(/\{(\w+)\}/g, (_, name: string) => String(values?.[name]))
    const shape = localizeOutput(labels, out).marks!.shapes![2]
    expect(shape.text).toBe('3板')
    expect(shape.tooltip!.split('\n')).toEqual([
      '涨停 · 第 3 板',
      '涨停价 13.31（收盘 ≥ 13.305）',
      '跌停价 10.89（收盘 ≤ 10.895）· ±10%',
      // 宿主没给这一句的翻译：留英文默认（占位符已填好）。
      'High 13.31 · low 13.31 · close 13.31',
    ])
  })

  it('读数：事件那一根写说明（第几板 / 炸板），平常的一根没有', () => {
    const out = computeStudy(LIMIT_BOARD, bars, {}, env())
    expect(out.notes![3]).toEqual({ key: 'verdictUp', text: 'Limit up · board 3', values: { n: 3 } })
    expect(out.notes![4]?.key).toBe('verdictBroken')
    expect(out.notes![8]).toBeNull()
  })

  it('关掉跌停一侧、炸板翘板时不标', () => {
    const out = computeStudy(LIMIT_BOARD, bars, { downSide: false, opened: false }, env())
    expect(out.marks!.shapes!.map((shape) => shape.index)).toEqual([1, 2, 3])
  })

  it('分钟 K 不标，读数写「只在日 K」', () => {
    const out = computeStudy(LIMIT_BOARD, bars, {}, env({ intervalMs: 60_000 }))
    expect(out.marks).toBeUndefined()
    expect(out.notes![0]?.key).toBe('dailyOnly')
  })

  it('品种没有涨跌幅（加密货币、没给规则）不标，读数写明', () => {
    for (const market of [null, { priceLimitPercent: null, timeZone: 'UTC', tradingSessions: [] }]) {
      const out = computeStudy(LIMIT_BOARD, bars, {}, env({ market }))
      expect(out.marks).toBeUndefined()
      expect(out.notes![0]?.key).toBe('noLimits')
    }
  })
})
