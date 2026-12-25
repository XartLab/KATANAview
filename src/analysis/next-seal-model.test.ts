// SPDX-License-Identifier: AGPL-3.0-only
// 「明天谁容易接上」的纯计算：摆位、框、过去一年的比例与单只票的估计。
import { cnNextSeal } from './next-seal-tool'
import { describe, expect, it } from 'vite-plus/test'
import {
  chanceOf,
  columnOf,
  COLUMNS,
  cornerAt,
  counted,
  inside,
  isWide,
  nextStocks,
  pastOf,
  PICK,
  pickOf,
  rateOf,
  RATIOS,
  rowOf,
  ROWS,
  spotOf,
  TIMES,
  type NextStock,
  FEW,
  gainsOf,
  gainText,
} from './next-seal-model'
import stats from './next-seal.stats.json'

/** 2026-12-24 当天几点几分（北京时间）。 */
const at = (hour: number, minute: number) => Date.UTC(2026, 11, 24, hour - 8, minute)
const row = (symbol: string, over: Record<string, unknown> = {}) => ({
  symbol,
  name: symbol,
  status: 'sealed',
  tier: 1,
  firstSealedAt: at(9, 50),
  sealAmount: 2e7,
  floatMarketCap: 1e9,
  ...over,
})
const stock = (over: Partial<NextStock> = {}): NextStock => ({
  code: 'x',
  name: 'x',
  tier: 1,
  minute: 590,
  ratio: 0.02,
  wide: false,
  topics: [],
  chance: 0,
  again: null,
  ...over,
})

describe('明天谁容易接上', () => {
  it('只要封住的、数齐的；题材从涨停原因拆，第二天接没接上照第二天的梯队', () => {
    const rows = [
      row('600001.XSHG'),
      row('300002.XSHE', { tier: 2, firstSealedAt: at(9, 25), sealAmount: 1e8 }),
      row('600003.XSHG', { status: 'broken' }),
      row('600004.XSHG', { sealAmount: null }),
      row('600005.XSHG', { floatMarketCap: 0 }),
      row('920001.BJSE'),
    ]
    const today = nextStocks(rows, [{ symbol: '600001.XSHG', reasons: '液冷+机器人' }], null)
    expect(today.map((item) => item.code).sort()).toEqual(['300002.XSHE', '600001.XSHG'])
    expect(today.find((item) => item.code === '600001.XSHG')).toMatchObject({
      minute: 590,
      ratio: 0.02,
      wide: false,
      topics: ['液冷', '机器人'],
      again: null,
    })
    const known = nextStocks(rows, [], [row('600001.XSHG', { tier: 2 }), row('300002.XSHE', { status: 'missed' })])
    expect(Object.fromEntries(known.map((item) => [item.code, item.again]))).toEqual({
      '600001.XSHG': true,
      '300002.XSHE': false,
    })
  })

  it('封得越早、封单越厚、板越高，估得越高；20% 的低得多', () => {
    const base = chanceOf(stock())
    expect(chanceOf(stock({ minute: 571 }))).toBeGreaterThan(base)
    expect(chanceOf(stock({ minute: 860 }))).toBeLessThan(base)
    expect(chanceOf(stock({ ratio: 0.06 }))).toBeGreaterThan(base)
    expect(chanceOf(stock({ ratio: 0.0005 }))).toBeLessThan(base)
    expect(chanceOf(stock({ tier: 2 }))).toBeGreaterThan(base)
    expect(chanceOf(stock({ wide: true }))).toBeLessThan(base / 2)
  })

  it('估计按次数平均回去，全部差不到 1 个百分点、框里差不到 5 个：两边分格一致', () => {
    for (const pick of [
      PICK,
      { ...PICK, tier: 2 as const },
      { ...PICK, until: 12, least: 0, wide: true, auction: true },
    ]) {
      let [count, sum] = [0, 0]
      for (const [tier, wide, column, ratio, times] of stats.cells as [number, number, number, number, number][]) {
        const one = stock({
          tier: tier + 1,
          wide: wide === 1,
          minute: column === 0 ? 560 : TIMES[column - 1]!,
          ratio: RATIOS[ratio]!,
        })
        if (!inside(one, pick)) continue
        count += times
        sum += times * chanceOf(one)
      }
      const { box } = pastOf(pick)
      expect(count).toBe(box.count)
      expect(Math.abs(sum / count - rateOf(box)!)).toBeLessThan(pick.wide ? 0.01 : 0.05)
    }
    const { box, all } = pastOf(PICK)
    expect(rateOf(box)!).toBeGreaterThan(rateOf(all)! + 0.05)
  })

  it('第二天赚亏：四档加起来等于有日线的次数，没接上的比框里的差', () => {
    const { box, miss, all } = gainsOf(PICK)
    for (const gain of [box, miss, all]) expect(gain.moves.reduce((sum, count) => sum + count, 0)).toBe(gain.known)
    expect(box.known).toBeLessThanOrEqual(pastOf(PICK).box.count)
    expect(all.known).toBeLessThanOrEqual(pastOf(PICK).all.count)
    expect(gainText(miss)!.close).toBeLessThan(gainText(box)!.close)
    expect(gainText(miss)!.shares[0]!).toBeGreaterThan(gainText(box)!.shares[0]!)
  })

  it('接上的第二天收盘就是涨停：只算 10% 的，平均差不多 +10%', () => {
    const { box, miss } = gainsOf(PICK)
    const again = (box.close - miss.close) / (box.known - miss.known) / 1e4
    expect(again).toBeGreaterThan(0.095)
    expect(again).toBeLessThan(0.105)
  })

  it('没接上的合计跟另一份从原始日线重算的一样；5% 的分界跟文案一致', () => {
    expect(gainsOf(PICK).miss).toEqual({ known: 1999, open: 325135, close: -206749, moves: [388, 779, 617, 215] })
    expect(stats.moves).toEqual([-0.05, 0, 0.05])
  })

  it('次数太少不写赚亏', () => {
    expect(gainText({ known: FEW - 1, open: 0, close: 0, moves: [0, 0, 0, FEW - 1] })).toBeNull()
  })

  it('框：竞价就封的、20% 的默认不算；放宽只会更多', () => {
    expect(inside(stock(), PICK)).toBe(true)
    expect(inside(stock({ minute: 565 }), PICK)).toBe(false)
    expect(inside(stock({ minute: 565 }), { ...PICK, auction: true })).toBe(true)
    expect(inside(stock({ minute: 600 }), PICK)).toBe(false)
    expect(inside(stock({ ratio: 0.009 }), PICK)).toBe(false)
    expect(counted(stock({ wide: true }), PICK)).toBe(false)
    expect(counted(stock({ tier: 5 }), { ...PICK, tier: 3 })).toBe(true)
    const wider = pastOf({ ...PICK, until: 8, least: 2 })
    expect(wider.box.count).toBeGreaterThan(pastOf(PICK).box.count)
    // 每一列加起来（框的那几列）就是框里的。
    const inBox = wider.columns.slice(1, 9).reduce((sum, item) => sum + item.count, 0)
    expect(inBox).toBe(wider.box.count)
    expect(rateOf({ count: 29, again: 10 })).toBe(null)
  })

  it('摆位：每格一样宽，午休不占地方；角落吸到格边', () => {
    expect([columnOf(560), columnOf(570), columnOf(690), columnOf(780), columnOf(899)]).toEqual([0, 1, 8, 9, 12])
    expect([rowOf(0), rowOf(0.01), rowOf(5)]).toEqual([0, 5, ROWS - 1])
    expect(spotOf({ minute: 560, ratio: 0 }).x).toBeCloseTo(0.5 / COLUMNS)
    // 11:29 贴着 11:00 那一列的右边，不会停在四分之一处。
    expect(spotOf({ minute: 689, ratio: 0 }).x * COLUMNS).toBeGreaterThan(8.9)
    const far = spotOf({ minute: 899, ratio: 9 })
    expect(far.x).toBeLessThan(1)
    expect(far.y).toBeLessThan(1)
    expect(cornerAt(5 / COLUMNS, 5 / ROWS)).toEqual({ until: 4, least: 5 })
    expect(cornerAt(0, 2)).toEqual({ until: 1, least: ROWS - 1 })
  })

  it('认得出 20% 的；存坏了的参数回到起始', () => {
    expect(['300750.XSHE', '688981.XSHG', '600300.XSHG', '003068.XSHE'].map(isWide)).toEqual([true, true, false, false])
    expect(pickOf({ until: 99, least: 1.5, tier: 7, wide: 'x' })).toEqual(PICK)
    expect(pickOf({ until: 6, least: 0, tier: 2, wide: true, auction: true })).toEqual({
      until: 6,
      least: 0,
      tier: 2,
      wide: true,
      auction: true,
    })
  })
})

it('没点「估得准不准」时上一天的日期是 null，不发空串（空串过不了日期校验）', () => {
  expect(cnNextSeal().dataModel).toMatchObject({ params: { back: null } })
})
