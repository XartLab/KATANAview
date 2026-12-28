// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { abnormalRows, type AbnormalSeries } from './cn-abnormal'
import { previousTradingDay } from './rules'
import { CN_ABNORMAL_EDGE } from './wire/cn/cycle'

function calendarTo(end: string, days: number): string[] {
  const out = [end]
  while (out.length < days) out.unshift(previousTradingDay(out[0]!, 'cn'))
  return out
}

/** changes：最后几天的涨跌幅（小数），前面补 0；null 是停牌。gapAt 这天换昨收（除权）。 */
function stock(
  ref: string,
  changes: (number | null)[],
  length: number,
  extra: Partial<AbnormalSeries> = {},
): AbnormalSeries {
  const all = [...Array<number>(length - changes.length).fill(0), ...changes]
  const close: number[] = []
  const prev: number[] = []
  let price = 100
  for (const change of all) {
    if (change === null) {
      close.push(Number.NaN)
      prev.push(Number.NaN)
      continue
    }
    prev.push(price)
    price *= 1 + change
    close.push(price)
  }
  return { ref, name: '某股', close, prev, ...extra }
}

const REFS = ['000002.XSHG', '000001.XSHG', '399107.XSHE', '399001.XSHE', '000688.XSHG', '399102.XSHE', '899050.BJSE']

function run(
  series: AbnormalSeries[],
  options: { end?: string; days?: number; index?: Map<string, Map<string, number>> } = {},
) {
  const calendar = calendarTo(options.end ?? '2026-12-25', options.days ?? 60)
  const flat = new Map(calendar.map((date) => [date, 0]))
  return abnormalRows({
    calendar,
    stored: calendar.map(() => true),
    end: calendar.length - 1,
    series,
    benchmarks: options.index ?? new Map(REFS.map((ref) => [ref, flat])),
  }).rows
}

const only = (series: AbnormalSeries, options?: Parameters<typeof run>[1]) => run([series], options)[0]

describe('异动边缘（交易所异常波动口径）', () => {
  it('3 日：区间涨幅减指数区间涨幅，主板 +20% 正好触发，19.9% 是边缘', () => {
    // 1.1 × 1.0909090909 = 1.2
    expect(only(stock('600000.XSHG', [0.1, 1.2 / 1.1 - 1], 60))).toMatchObject({
      status: 'triggered',
      deviate3: 0.2,
      threshold3: 0.2,
    })
    expect(only(stock('600000.XSHG', [0.099, 1.199 / 1.099 - 1], 60))).toMatchObject({
      status: 'edge',
      closeness3: 0.995,
    })
  })

  it('10 日 +100% / −50%、30 日 +200% / −70%，负向更严', () => {
    const up = only(stock('300750.XSHE', Array<number>(10).fill(2 ** 0.1 - 1), 60))
    expect(up).toMatchObject({ threshold10: 1, closeness10: 1, status: 'triggered' })
    const down = only(
      stock(
        '600000.XSHG',
        [...Array(30)].map((_, i) => (i % 3 === 2 ? 0.3 ** 0.1 - 1 : 0)),
        60,
      ),
    )
    expect(down).toMatchObject({ threshold30: 0.7, closeness30: 1 })
  })

  it('北交所：3 日 ±40%、10 日 +150% / −60%、30 日 +300% / −75%（北交所规则 5.4.3）', () => {
    const row = only(stock('920001.BJSE', [0.1, 1.3 / 1.1 - 1], 60))
    expect(row).toMatchObject({ threshold3: 0.4, threshold10: 1.5, threshold30: 3, status: 'edge' })
  })

  it('公告过异动后重新起算：触发日之后的 3 日窗口不再带它', () => {
    const row = only(stock('600000.XSHG', [0.1, 0.1, 0.05], 60))
    // 第二天 +21% 触发并公告；第三天只算自己的 5%。
    expect(row).toBeUndefined()
    expect(only(stock('600000.XSHG', [0.1, 0.1], 60))?.status).toBe('triggered')
    // 重新起算后下一天再涨也要从 0 攒：触发当天的「明日触发」超过涨停，空着。
    expect(only(stock('600000.XSHG', [0.1, 0.1], 60))?.nextMove).toBeNull()
  })

  it('停牌跨窗口：停牌日不计入，指数涨跌照区间算', () => {
    const calendar = calendarTo('2026-12-25', 60)
    const rising = new Map(calendar.map((date, at) => [date, at === 58 ? 0.01 : 0]))
    const row = only(stock('600000.XSHG', [0.1, null, 0.1], 60), {
      index: new Map(REFS.map((ref) => [ref, rising])),
    })
    expect(row).toMatchObject({ status: 'triggered', deviate3: 0.2 })
  })

  it('除权日按交易所昨收算，不算大跌', () => {
    const series = stock('600000.XSHG', [0.1, 0.05], 60)
    const close = [...(series.close as number[])]
    const prev = [...(series.prev as number[])]
    // 最后一天 10 送 10：昨收减半。
    prev[59] = prev[59]! / 2
    close[59] = close[59]! / 2
    expect(only({ ...series, close, prev })).toMatchObject({ deviate3: 0.155 })
  })

  it('主板 ST 换规则那天：2026-07-03 按 ±12%，2026-07-06 按 ±20%', () => {
    const st = stock('600000.XSHG', [0.05, 0.05, 0.02], 60, { name: 'ST某某' })
    expect(only(st, { end: '2026-07-03' })).toMatchObject({ st: true, threshold3: 0.12, status: 'triggered' })
    expect(only(st, { end: '2026-07-06' })).toMatchObject({ st: true, threshold3: 0.2, status: 'watch' })
  })

  it('明天再涨多少会触发（指数按不动估）', () => {
    const row = only(stock('600000.XSHG', [0.05, 0.05], 60))
    expect(row?.nextMove).toBeCloseTo(1.2 / 1.1025 - 1, 3)
    const down = only(stock('600000.XSHG', [-0.06, -0.06], 60))
    expect(down?.nextMove).toBeCloseTo(0.8 / 0.8836 - 1, 3)
  })

  it('每个板块只有一个指数：缺了、缺最新一天或缺要用的某天都写判不了，留在列表里，不拿别的指数顶', () => {
    const calendar = calendarTo('2026-12-25', 60)
    const flat = new Map(calendar.map((date) => [date, 0]))
    const all = new Map(REFS.map((ref) => [ref, flat]))
    const series = stock('600000.XSHG', [0.1, 0.05], 60)
    expect(only(series)?.benchmark).toBe('000002.XSHG')
    for (const lacking of [undefined, calendar[59]!, calendar[50]!]) {
      const index = new Map(all)
      if (lacking === undefined) index.delete('000002.XSHG')
      else index.set('000002.XSHG', new Map([...flat].filter(([date]) => date !== lacking)))
      expect(only(series, { index })).toMatchObject({
        status: 'na',
        reason: 'noBenchmark',
        maxCloseness: null,
        nextMove: null,
        benchmark: '000002.XSHG',
      })
    }
    // 平静的票也照样列出。
    expect(only(stock('920001.BJSE', [0.01], 60), { index: new Map() })).toMatchObject({ reason: 'noBenchmark' })
  })

  it('存档头一天停牌的老股不算新股', () => {
    const old = stock('600000.XSHG', [], 4)
    const late = stock('600001.XSHG', [0.08, 0.08], 4)
    const close = [...(late.close as number[])].map((value, at) => (at === 0 ? Number.NaN : value))
    expect(run([old, { ...late, close }], { days: 4 }).find((row) => row.symbol === '600001.XSHG')?.reason).not.toBe(
      'newListing',
    )
    // 上市首日简称带 N：就算第一天涨得不出格也认成新股。
    const base = stock('600000.XSHG', [], 60)
    const marked = stock('600002.XSHG', [0.08, 0.08], 60, {
      names: [
        { at: 57, name: 'N某股' },
        { at: 58, name: 'C某股' },
      ],
    })
    const fresh = [...(marked.close as number[])].map((value, at) => (at < 57 ? Number.NaN : value))
    expect(run([base, { ...marked, close: fresh }]).find((row) => row.symbol === '600002.XSHG')?.reason).toBe(
      'newListing',
    )
  })

  it('一天缺包波及很多平静的票：判得了的排前面，判不了的每种原因最多列 20 只，其余合成一行写只数', () => {
    const calendar = calendarTo('2026-12-25', 60)
    const series = Array.from({ length: 30 }, (_, i) => stock(`${600000 + i}.XSHG`, [0.001], 60))
    const loud = stock('600100.XSHG', [0.1, 0.1], 60)
    const rows = abnormalRows({
      calendar,
      stored: calendar.map((_, at) => at !== 50),
      end: 59,
      series: [...series, loud],
      benchmarks: new Map(REFS.map((ref) => [ref, new Map(calendar.map((date) => [date, 0]))])),
    }).rows
    expect(rows[0]).toMatchObject({ symbol: '600100.XSHG', status: 'triggered', date: '2026-12-25', count: null })
    expect(rows).toHaveLength(22)
    expect(rows.at(-1)).toMatchObject({ reason: 'archiveGap', count: 10, status: 'na' })
  })

  it('明日触发写明是哪个交易日收盘：数据日之后的下一个交易日', () => {
    const row = only(stock('600000.XSHG', [0.05, 0.05], 60), { end: '2026-12-24' })
    expect(row).toMatchObject({ date: '2026-12-24', nextDate: '2026-12-25' })
    expect(only(stock('600000.XSHG', [0.1, 0.1], 60))).toMatchObject({ nextMove: null, nextDate: null })
  })

  it('停牌超过 90 个交易日的也留在列表里，写停牌', () => {
    const halted = stock('600001.XSHG', [...Array<null>(100).fill(null)], 130)
    const rows = run([stock('600000.XSHG', [], 130), halted], { days: 130 })
    expect(rows.find((row) => row.symbol === '600001.XSHG')).toMatchObject({ status: 'na', reason: 'suspended' })
  })

  it('停牌、新股、缺日线、旧北交所规则写原因，不当成没触发', () => {
    expect(only(stock('600000.XSHG', [0.08, 0.08, null], 60))).toMatchObject({
      status: 'na',
      reason: 'suspended',
      nextMove: null,
    })
    const fresh = stock('600001.XSHG', [0.3, 0.3], 60)
    const close = [...(fresh.close as number[])].map((value, at) => (at < 58 ? Number.NaN : value))
    const old = stock('600000.XSHG', [], 60)
    expect(run([old, { ...fresh, close }]).find((row) => row.symbol === '600001.XSHG')).toMatchObject({
      status: 'na',
      reason: 'newListing',
    })
    const calendar = calendarTo('2026-12-25', 60)
    const gap = abnormalRows({
      calendar,
      stored: calendar.map((_, at) => at !== 55),
      end: 59,
      series: [stock('600000.XSHG', [0.01], 60)],
      benchmarks: new Map(REFS.map((ref) => [ref, new Map(calendar.map((date) => [date, 0]))])),
    }).rows[0]
    expect(gap).toMatchObject({ status: 'na', reason: 'archiveGap' })
    expect(only(stock('920001.BJSE', [0.1], 60), { end: '2026-07-03' })).toMatchObject({
      status: 'na',
      reason: 'oldRules',
    })
  })

  it('行的字段就是 cn.abnormalEdge 的字段，按接近度从高到低、判不了的排后面', () => {
    const rows = run([
      stock('600000.XSHG', [0.08, 0.08, null], 60),
      stock('600002.XSHG', [0.05, 0.08], 60),
      stock('600003.XSHG', [0.1, 0.1], 60),
    ])
    expect(rows.map((row) => row.symbol)).toEqual(['600003.XSHG', '600002.XSHG', '600000.XSHG'])
    for (const row of rows) expect(Object.keys(row).sort()).toEqual(CN_ABNORMAL_EDGE.fields.map((f) => f.name).sort())
  })
})
