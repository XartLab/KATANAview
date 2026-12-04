// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { deviationRows, reachOf, statusOf, type DeviationInput, type DeviationSeries } from './cn-deviation'
import { previousTradingDay } from './rules'

/** 截至 end 的 n 个交易日（从早到晚）。 */
function days(end: string, n: number): string[] {
  const out = [end]
  while (out.length < n) out.unshift(previousTradingDay(out[0]!, 'cn'))
  return out
}

/** 每天的涨跌幅（%，null 是那天没行情）→ 收盘与昨收；起点 10 元。 */
function stock(ref: string, name: string, changes: readonly (number | null)[]): DeviationSeries {
  const close: number[] = []
  const prev: number[] = []
  let last = 10
  for (const change of changes) {
    if (change === null) {
      close.push(Number.NaN)
      prev.push(Number.NaN)
      continue
    }
    prev.push(last)
    last = last * (1 + change / 100)
    close.push(last)
  }
  return { ref, name, close, prev }
}

const BENCHES = [
  '000002.XSHG',
  '000001.XSHG',
  '000688.XSHG',
  '399107.XSHE',
  '399001.XSHE',
  '399102.XSHE',
  '899050.BJSE',
]

/** 基准每天都是 bench（%）；without 里的指数不给数。 */
function input(
  calendar: string[],
  series: DeviationSeries[],
  bench = 0,
  without: readonly string[] = [],
): DeviationInput {
  const benchmarks = new Map(
    BENCHES.filter((ref) => !without.includes(ref)).map((ref) => [ref, new Map(calendar.map((date) => [date, bench]))]),
  )
  return { calendar, stored: calendar.map(() => true), end: calendar.length - 1, series, benchmarks }
}

const rowOf = (data: DeviationInput, ref: string) => deviationRows(data).rows.find((row) => row.symbol === ref)

describe('偏离值与阈值', () => {
  const cal = days('2026-12-04', 3)
  it('主板 3 日累计 +20% 正好触发，差一点是边缘', () => {
    // 基准每天 +1%：个股每天要多涨 1 个点，单日偏离才是 20/3。
    const exact = stock('605990.XSHG', 'A', [1 + 20 / 3, 1 + 20 / 3, 1 + 20 / 3])
    const near = stock('605991.XSHG', 'B', [7.6, 7.6, 7.6])
    const data = input(cal, [exact, near], 1)
    expect(rowOf(data, '605990.XSHG')).toMatchObject({ dev3: 20, close3: 1, status: 'triggered', threshold: 20 })
    expect(rowOf(data, '605991.XSHG')).toMatchObject({ dev3: 19.8, status: 'edge' })
  })
  it('偏离是单日偏离相加，不是区间涨幅之差', () => {
    const series = stock('605990.XSHG', 'A', [10, 10, -5])
    // 连乘是 +14.95%，相加是 +15%。
    expect(rowOf(input(cal, [series]), '605990.XSHG')?.dev3).toBe(15)
  })
  it('创业板同样 +20% 只是观察，+30% 才触发；北交所要 +40%', () => {
    const data = input(cal, [
      stock('300001.XSHE', 'G1', [10, 5, 5]),
      stock('300002.XSHE', 'G2', [10, 10, 10]),
      stock('920001.BJSE', 'B1', [10, 10, 10]),
      stock('920002.BJSE', 'B2', [14, 14, 12]),
    ])
    expect(rowOf(data, '300001.XSHE')).toMatchObject({ status: 'watch', threshold: 30 })
    expect(rowOf(data, '300002.XSHE')?.status).toBe('triggered')
    expect(rowOf(data, '920001.BJSE')).toMatchObject({ close3: 0.75, status: 'edge', threshold: 40 })
    expect(rowOf(data, '920002.BJSE')?.status).toBe('triggered')
  })
  it('严重异常波动负向更严：10 日 −50% 触发，同样幅度向上只到一半', () => {
    const cal10 = days('2026-12-04', 10)
    const data = input(cal10, [
      stock(
        '600001.XSHG',
        'D',
        Array.from({ length: 10 }, () => -5),
      ),
      stock(
        '600002.XSHG',
        'U',
        Array.from({ length: 10 }, () => 5),
      ),
    ])
    expect(rowOf(data, '600001.XSHG')).toMatchObject({ dev10: -50, close10: -1, window: 10, threshold: -50 })
    // 向上：3 日 15/20 = 0.75 比 10 日 50/100 = 0.5 近，主窗口是 3 日。
    expect(rowOf(data, '600002.XSHG')).toMatchObject({ close10: 0.5, window: 3, status: 'edge' })
  })
  it('平静的票不列', () => {
    expect(rowOf(input(cal, [stock('605990.XSHG', 'A', [1, 1, 1])]), '605990.XSHG')).toBeUndefined()
  })
})

describe('基准按板块', () => {
  const cal = days('2026-12-04', 3)
  const all = [
    stock('605990.XSHG', 'SH', [8, 8, 8]),
    stock('688001.XSHG', 'STAR', [12, 12, 12]),
    stock('000001.XSHE', 'SZ', [8, 8, 8]),
    stock('300001.XSHE', 'GEM', [12, 12, 12]),
    stock('920001.BJSE', 'BJ', [16, 16, 16]),
  ]
  it('各板块用自己的指数', () => {
    const rows = deviationRows(input(cal, all)).rows
    expect(Object.fromEntries(rows.map((row) => [row.name, row.benchmark]))).toEqual({
      SH: '000002.XSHG',
      STAR: '000688.XSHG',
      SZ: '399107.XSHE',
      GEM: '399102.XSHE',
      BJ: '899050.BJSE',
    })
  })
  it('首选指数没数就用回退的', () => {
    const rows = deviationRows(input(cal, all, 0, ['000002.XSHG', '899050.BJSE'])).rows
    expect(rows.find((row) => row.name === 'SH')?.benchmark).toBe('000001.XSHG')
    expect(rows.find((row) => row.name === 'BJ')?.benchmark).toBe('000001.XSHG')
  })
  it('基准涨了，偏离就少了', () => {
    const row = deviationRows(input(cal, all, 2)).rows.find((item) => item.name === 'SH')
    expect(row?.dev3).toBe(18)
  })
  it('基准都没数写原因，不当 0', () => {
    const row = deviationRows(input(cal, all, 0, ['000002.XSHG', '000001.XSHG'])).rows.find(
      (item) => item.name === 'SH',
    )
    expect(row).toMatchObject({ status: 'na', reason: 'noBenchmark', dev3: null })
  })
})

describe('判不了的写原因', () => {
  it('主板 ST 在 2026-07-06 前不判（旧特别规定待核对），之后照主板', () => {
    const before = input(days('2026-07-03', 3), [stock('605990.XSHG', 'ST模拟', [8, 8, 8])])
    expect(rowOf(before, '605990.XSHG')).toMatchObject({ status: 'na', reason: 'stLegacy', st: true })
    const after = input(days('2026-12-04', 3), [stock('605990.XSHG', '*ST模拟', [8, 8, 8])])
    expect(rowOf(after, '605990.XSHG')).toMatchObject({ status: 'triggered', st: true, limitPercent: 10 })
  })
  it('新股：上市不设涨跌幅的 5 天不计入，够 3 天才判', () => {
    const cal = days('2026-12-04', 9)
    // 第 2 天上市（存档头一天之后出现），头 5 个交易日不设涨跌幅；到最后一天只有 3 天有涨跌幅。
    const listed = stock('605990.XSHG', 'N', [null, 40, 20, 10, 10, 10, 8, 8, 8])
    expect(rowOf(input(cal, [listed]), '605990.XSHG')).toMatchObject({ status: 'triggered', dev3: 24 })
    const early = input(cal.slice(0, 8), [
      { ...listed, close: Array.from(listed.close).slice(0, 8), prev: Array.from(listed.prev).slice(0, 8) },
    ])
    expect(rowOf(early, '605990.XSHG')).toMatchObject({ status: 'na', reason: 'newListing', dev3: null })
    // 明天还在不设涨跌幅的那几天里：明天没有涨跌幅（板块列不写档位）。
    const fresh = input(cal.slice(0, 4), [
      { ...listed, close: Array.from(listed.close).slice(0, 4), prev: Array.from(listed.prev).slice(0, 4) },
    ])
    expect(rowOf(fresh, '605990.XSHG')).toMatchObject({ reason: 'newListing', limitPercent: null })
  })
  it('今天停牌：停牌前在观察以上的照停牌前的数列出，平静的不列', () => {
    const cal = days('2026-12-04', 4)
    const hot = stock('605990.XSHG', 'H', [8, 8, 8, null])
    const calm = stock('605991.XSHG', 'C', [1, 1, 1, null])
    const data = input(cal, [hot, calm])
    expect(rowOf(data, '605990.XSHG')).toMatchObject({
      status: 'na',
      reason: 'suspended',
      dev3: 24,
      date: cal[2],
      nextUp: null,
      limitPercent: 10,
    })
    expect(rowOf(data, '605991.XSHG')).toBeUndefined()
  })
  it('窗口中间停牌的日子跳过，往前数够有行情的天', () => {
    const cal = days('2026-12-04', 4)
    const row = rowOf(input(cal, [stock('605990.XSHG', 'P', [8, null, 8, 8])]), '605990.XSHG')
    expect(row).toMatchObject({ dev3: 24, status: 'triggered' })
  })
  it('存档缺一天：那个窗口没有数，写缺日', () => {
    const cal = days('2026-12-04', 12)
    const data = input(cal, [
      stock(
        '605990.XSHG',
        'G',
        Array.from({ length: 12 }, () => 7),
      ),
    ])
    data.stored = data.stored.map((_, at) => at !== 5)
    expect(rowOf(data, '605990.XSHG')).toMatchObject({ dev3: 21, dev10: null, reason: 'archiveGap' })
  })
  it('存档不够 30 天：30 日窗口没有数，写天数不够', () => {
    const cal = days('2026-12-04', 10)
    expect(
      rowOf(
        input(cal, [
          stock(
            '605990.XSHG',
            'S',
            Array.from({ length: 10 }, () => 7),
          ),
        ]),
        '605990.XSHG',
      ),
    ).toMatchObject({
      dev30: null,
      reason: 'short',
    })
  })
})

describe('明天再涨跌多少触发', () => {
  const cal = days('2026-12-04', 3)
  it('按前 2 天之和算 3 日窗口所需涨幅，跟明天的涨停比', () => {
    // 前两天（最后两天）偏离 +7 +5 = 12：明天要 +8% 触发，主板涨停 10%，够得着。
    const row = rowOf(input(cal, [stock('605990.XSHG', 'A', [6, 7, 5])]), '605990.XSHG')
    expect(row).toMatchObject({ nextUp: 8, nextUpDays: 3, nextUpReach: 'possible', limitPercent: 10 })
  })
  it('要涨的超过涨停：明天不可能；前两天已经超阈值：跌停也触发', () => {
    const far = rowOf(input(cal, [stock('605990.XSHG', 'F', [14, 3, 2])]), '605990.XSHG')
    expect(far).toMatchObject({ nextUp: 15, nextUpReach: 'impossible' })
    const maybe = rowOf(input(cal, [stock('300001.XSHE', 'M', [1, 20, 20])]), '300001.XSHE')
    // 创业板前两天 +40，3 日阈值 30：明天跌不过 10% 就触发，跌停（−20%）不触发，所以只是够得着。
    expect(maybe).toMatchObject({ nextUp: -10, nextUpReach: 'possible', limitPercent: 20 })
    // 前两天 +52（合成的数，只验算法）：明天要 −22%，比跌停（约 −20%）还低，跌停也触发。
    const sure = rowOf(input(cal, [stock('300002.XSHE', 'S', [1, 26, 26])]), '300002.XSHE')
    expect(sure).toMatchObject({ nextUp: -22, nextUpReach: 'certain' })
  })
  it('向下同理：取最容易触发的窗口', () => {
    const row = rowOf(input(cal, [stock('605990.XSHG', 'D', [-6, -7, -5])]), '605990.XSHG')
    expect(row).toMatchObject({ nextDown: -8, nextDownDays: 3, nextDownReach: 'possible' })
  })
  it('低价股按取整后的涨跌停价判可达（#2660 评审的例子）：收盘 1.98、前两天偏离 +9.95%，要 +10.05%，涨停 2.18 是 +10.10%，够得着', () => {
    const b = 1.98 / 1.05
    // 头一天 +2%，3 日偏离 11.95% 在观察档，才列出来。
    const series: DeviationSeries = {
      ref: '605990.XSHG',
      name: 'L',
      close: [1.836, b, 1.98],
      prev: [1.8, b / 1.0495, b],
    }
    const row = rowOf(input(cal, [series]), '605990.XSHG')
    expect(row?.nextUp).toBeCloseTo(10.05, 2)
    expect(row?.nextUpReach).toBe('possible')
  })
  it('reachOf 的边界：正好等于涨停算够得着，不设涨跌幅总是够得着', () => {
    const range = { up: 10, down: -10 }
    expect(reachOf(10, range, 'up')).toBe('possible')
    expect(reachOf(10.01, range, 'up')).toBe('impossible')
    expect(reachOf(-10, range, 'up')).toBe('certain')
    expect(reachOf(-10, range, 'down')).toBe('possible')
    expect(reachOf(-10.01, range, 'down')).toBe('impossible')
    expect(reachOf(10, range, 'down')).toBe('certain')
    expect(reachOf(50, null, 'up')).toBe('possible')
  })
  it('statusOf 的分档：1、0.7、0.5', () => {
    expect([1, 0.99, 0.7, 0.69, 0.5, 0.49, -1, null].map(statusOf)).toEqual([
      'triggered',
      'edge',
      'edge',
      'watch',
      'watch',
      'calm',
      'triggered',
      'na',
    ])
  })
})
