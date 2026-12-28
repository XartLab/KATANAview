// SPDX-License-Identifier: AGPL-3.0-only
// 复权因子：新浪 hfq.js 的解析（假响应照 #462 调研笔记的形状自己写），以及数据集的缓存与报错。
import { describe, expect, it } from 'vite-plus/test'
import { runInBackground } from '../../priority.ts'
import { createFactors } from './factors.ts'
import { UpstreamError } from '../http.ts'
import { parseFactors, type Factor, type Sina } from './sina.ts'
import { parseFundEvents, type EastmoneyFund } from './eastmoney-fund.ts'
import type { Bar } from '@katanaview/market/datafeed'
import { adjustBars } from '@katanaview/market/adjust'

const utc = (text: string) => Date.parse(`${text}Z`)

describe('新浪复权因子的解析', () => {
  it('最新在前的 d、f 对换成按日期从早到晚；键名带不带引号都认', () => {
    const expected = [
      { time: utc('1900-01-01T00:00:00'), factor: 1 },
      { time: utc('2024-06-19T00:00:00'), factor: 8.2 },
      { time: utc('2025-06-26T00:00:00'), factor: 8.5 },
    ]
    expect(
      parseFactors(
        'var sh600519hfq={total:3,data:[{d:"2025-06-26",f:"8.5"},{d:"2024-06-19",f:"8.2"},{d:"1900-01-01",f:"1"}]}\n',
      ),
    ).toEqual(expected)
    // 2026-10-23 实测的写法：键名带引号、逗号后有空格、f 是 16 位小数的字符串，末尾跟一行注释。
    expect(
      parseFactors(
        'var sh600519hfq={"total":3,"data":[{"d":"2025-06-26", "f":"8.5000000000000000"},' +
          '{"d":"2024-06-19", "f":"8.2000000000000000"},{"d":"1900-01-01", "f":"1.0000000000000000"}]}\n/* QUJDRA== */',
      ),
    ).toEqual(expected)
  })

  it('data 是空的：这只没有因子；没有 data、有项认不出、因子不是正数：格式变了', () => {
    expect(parseFactors('var sz000001hfq={total:0,data:[]}')).toEqual([])
    for (const text of [
      '<html>blocked</html>',
      'var x={data:[{d:"2025-06-26",f:"8.5"},{date:"2024-06-19",f:"8.2"}]}',
      'var x={data:[{d:"2025-06-26",f:"0"}]}',
      // ETF 的写法（2026-10-23 实测 510500）：f 恒为 1，口径在 s、u，只读 f 会错成「没有除权」。
      'var sh510500hfq={"total":2,"data":[{"d":"2015-04-15", "f":"1", "s":"0.2803248300000000", "u":"0.0000000000000000"},' +
        '{"d":"1900-01-01", "f":"1", "s":"1.0000000000000000", "u":"0.0000000000000000"}]}',
    ])
      expect(() => parseFactors(text), text).toThrow(UpstreamError)
  })
})

describe('复权因子数据集', () => {
  const FACTORS: Factor[] = [{ time: utc('2024-06-19T00:00:00'), factor: 8.2 }]

  function setup(start: number, factors: () => Promise<Factor[]> = async () => FACTORS) {
    let at = start
    const asked: string[] = []
    const sina: Sina = {
      factors: (symbol) => {
        asked.push(symbol.code)
        return factors()
      },
    }
    const set = createFactors({ sina, now: () => at })
    return { set, asked, move: (to: number) => (at = to) }
  }

  it('每只一天只问一次（同时来的共用）；北京时间换日后重新问；指数不问上游、回空表', async () => {
    const { set, asked, move } = setup(utc('2026-10-22T01:00:00'))
    const [first, second] = await Promise.all([
      set.query({ symbol: '600519.XSHG' }),
      set.query({ symbol: '600519.XSHG' }),
    ])
    expect(first.rows).toEqual([{ date: utc('2024-06-19T00:00:00'), factor: 8.2 }])
    expect(second).toBe(first)
    move(utc('2026-10-22T15:59:00'))
    await set.query({ symbol: '600519.XSHG' })
    expect(asked).toEqual(['600519'])
    move(utc('2026-10-22T16:00:00'))
    await set.query({ symbol: '600519.XSHG' })
    expect(asked).toEqual(['600519', '600519'])
    expect((await set.query({ symbol: '000300.XSHG' })).rows).toEqual([])
    expect(asked).toHaveLength(2)
  })

  it('取不到写原因、不留缓存（下次重新问）；没接基金来源时 ETF 明说不支持、不问上游；品种写法不对是参数错', async () => {
    let fail = true
    const { set, asked } = setup(utc('2026-10-22T01:00:00'), async () => {
      if (fail) throw new UpstreamError('新浪财经：上游拒绝（403）')
      return FACTORS
    })
    await expect(set.query({ symbol: '600519.XSHG' })).rejects.toMatchObject({
      code: 'source_error',
      reason: { code: 'error' },
    })
    fail = false
    expect((await set.query({ symbol: '600519.XSHG' })).rows).toHaveLength(1)
    expect(asked).toHaveLength(2)
    await expect(set.query({ symbol: '510500.XSHG' })).rejects.toMatchObject({
      code: 'source_error',
      reason: { code: 'source_unsupported' },
    })
    expect(asked).toHaveLength(2)
    await expect(set.query({ symbol: '600519' })).rejects.toMatchObject({ code: 'invalid_request' })
    await expect(set.query({})).rejects.toMatchObject({ code: 'invalid_request' })
  })
})

// 2026-12-05 读的 fundf10.eastmoney.com/fhsp_510500.html 两张表（只留表，表头与周围的页面删掉）。
const PAGE_510500 =
  "<table class='w782 comm cfxq'><thead><tr><th class='first'>年份</th><th>权益登记日</th><th>除息日</th><th>每10份分红</th>" +
  "<th class='last'>分红发放日</th></tr></thead><tbody><tr><td>2026年</td><td>2026-07-14</td><td>2026-07-15</td>" +
  '<td>每10份派现金1.4900元</td><td>2026-07-20</td></tr> <tr><td>2024年</td><td>2024-05-16</td><td>2024-05-17</td>' +
  '<td>每10份派现金0.8700元</td><td>2024-05-22</td></tr> </tbody></table>' +
  "<table class='w782 comm fhxq'><thead><tr><th class='first'>年份</th><th>拆分折算日</th><th>拆分类型</th>" +
  "<th class='last'>拆分折算比例</th></tr></thead><tbody><tr><td>2022年</td><td>2022-08-26</td><td>份额分拆</td>" +
  '<td>1:1.1454</td></tr> <tr><td>2015年</td><td>2015-04-14</td><td>份额折算</td><td>1:0.2803</td></tr> </tbody></table>'
const EMPTY =
  "<table class='w782 comm cfxq'><tbody><tr><td align='center' colspan='5'>暂无分红信息!</td></tr></tbody></table>" +
  "<table class='w782 comm fhxq'><tbody><tr><td align='center' colspan='5'>暂无拆分信息!</td></tr></tbody></table>"

describe('东方财富基金分红送配的解析', () => {
  it('两张表换成按日期从早到晚的事件：每 10 份派现换成每份，拆分比例照「1:k」', () => {
    expect(parseFundEvents(PAGE_510500)).toEqual([
      { exDate: '2015-04-14', split: 0.2803 },
      { exDate: '2022-08-26', split: 1.1454 },
      { exDate: '2024-05-17', cash: 0.087 },
      { exDate: '2026-07-15', cash: 0.149 },
    ])
    expect(parseFundEvents(EMPTY)).toEqual([])
  })

  it('少一张表、有行认不出：格式变了，不静默丢一次分红', () => {
    for (const html of [
      '<html>blocked</html>',
      EMPTY.replace('fhxq', 'other'),
      PAGE_510500.replace('每10份派现金1.4900元', '每10份送1份'),
      PAGE_510500.replace('1:1.1454', '1:0'),
    ])
      expect(() => parseFundEvents(html), html).toThrow(UpstreamError)
  })
})

describe('基金的复权因子', () => {
  const day = (date: string) => Date.parse(`${date}T00:00:00Z`)
  const bar = (date: string, close: number): Bar => ({
    time: day(date),
    open: close,
    high: close,
    low: close,
    close,
    volume: 1,
  })
  // 腾讯 510500 不复权日线（2026-12-05 读）。
  const BARS = [
    bar('2015-04-10', 2.243),
    bar('2015-04-15', 7.818),
    bar('2022-08-26', 7.22),
    bar('2022-08-29', 6.3),
    bar('2024-05-16', 5.6),
    bar('2026-07-14', 8.413),
    bar('2026-07-15', 8.151),
  ]

  function setup(now: string, bars: readonly Bar[] = BARS) {
    const asked: string[] = []
    const fund: EastmoneyFund = {
      events: async (code) => {
        asked.push(code)
        return parseFundEvents(PAGE_510500)
      },
    }
    const sina: Sina = { factors: async () => [] }
    // 跟真实的取数一样：开盘时间 ≤ end 的最后一根，往前不设限。
    const dailyBars = async (_: string, end: number) => bars.filter((item) => item.time <= end).slice(-1)
    return { set: createFactors({ sina, fund, dailyBars, now: () => utc(now) }), asked }
  }

  it('派现按前收合成比例、拆分从折算日的下一天起生效，按日期连乘；来源写东方财富', async () => {
    const { set, asked } = setup('2026-12-05T02:00:00')
    const table = await set.query({ symbol: '510500.XSHG' })
    expect(asked).toEqual(['510500'])
    expect(table.source.provider).toBe('eastmoney')
    const rows = table.rows as { date: number; factor: number }[]
    expect(rows.map((row) => new Date(row.date).toISOString().slice(0, 10))).toEqual([
      '2015-04-15',
      '2022-08-27',
      '2024-05-17',
      '2026-07-15',
    ])
    const split = 0.2803 * 1.1454
    expect(rows[1].factor).toBeCloseTo(split, 12)
    expect(rows[2].factor).toBeCloseTo(split * (5.6 / (5.6 - 0.087)), 12)
    expect(rows[3].factor).toBeCloseTo(rows[2].factor * (8.413 / (8.413 - 0.149)), 12)
  })

  it('PIT：还没到除息日的那次不算（前收还不知道）', async () => {
    const { set } = setup('2026-07-14T02:00:00')
    expect((await set.query({ symbol: '510500.XSHG' })).rows).toHaveLength(3)
  })

  it('PIT：折算日当天折算还没生效，不进因子表；当天的不复权价前复权后不变', async () => {
    // 北京时间 2022-08-26 10:00：折算日就是今天，新价 08-29 才有。原先按原始日期比会把 08-27 生效的因子算进来，7.22 被缩成约 6.30。
    const { set } = setup('2022-08-26T02:00:00')
    const rows = (await set.query({ symbol: '510500.XSHG' })).rows as { date: number; factor: number }[]
    expect(rows.map((row) => new Date(row.date).toISOString().slice(0, 10))).toEqual(['2015-04-15'])
    const factors = rows.map((row) => ({ time: row.date, factor: row.factor }))
    const [today] = adjustBars([bar('2022-08-26', 7.22)], factors, 'forward')
    expect(today.close).toBe(7.22)
    // 第二天（08-27 起）生效了才进来。
    const { set: later } = setup('2022-08-29T02:00:00')
    expect((await later.query({ symbol: '510500.XSHG' })).rows).toHaveLength(2)
  })

  it('停牌几个月：前收取停牌前最后一根，不因为隔得远就跳过这次分红', async () => {
    // 2024-05-17 分红前最后一根是 01-05（隔了 130 多天）；原先只看前 60 天，窗口空了就静默跳过这次分红。
    const bars = [...BARS.filter((item) => item.time !== day('2024-05-16')), bar('2024-01-05', 5.9)].sort(
      (a, b) => a.time - b.time,
    )
    const { set } = setup('2026-12-05T02:00:00', bars)
    const rows = (await set.query({ symbol: '510500.XSHG' })).rows as { date: number; factor: number }[]
    expect(rows).toHaveLength(4)
    expect(rows[2].factor / rows[1].factor).toBeCloseTo(5.9 / (5.9 - 0.087), 12)
  })

  it('事件早于这个源的第一根日线：跳过，前复权的价跟带上它时一样（510300 上市前折算的情形）', async () => {
    // 日线从 2022-08-29 才有：2015、2022 两次折算都在第一根之前，取不到前收，跳过；剩下的两次照算。
    const { set } = setup(
      '2026-12-05T02:00:00',
      BARS.filter((item) => item.time >= day('2022-08-29')),
    )
    const rows = (await set.query({ symbol: '510500.XSHG' })).rows as { date: number; factor: number }[]
    expect(rows.map((row) => new Date(row.date).toISOString().slice(0, 10))).toEqual(['2024-05-17', '2026-07-15'])
    const { set: full } = setup('2026-12-05T02:00:00')
    const all = (await full.query({ symbol: '510500.XSHG' })).rows as { date: number; factor: number }[]
    const forward = (table: { date: number; factor: number }[]) =>
      adjustBars(
        [bar('2022-08-29', 6.3)],
        table.map((row) => ({ time: row.date, factor: row.factor })),
        'forward',
      )[0].close
    expect(forward(rows)).toBeCloseTo(forward(all), 12)
  })
})

it('后台查询带着取消信号，前台查询不搭它的车：取消掉的不连累图表', async () => {
  const signals: (AbortSignal | undefined)[] = []
  const sina: Sina = {
    factors: (_symbol, signal) => {
      signals.push(signal)
      return signal
        ? new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
        : Promise.resolve([])
    },
  }
  const set = createFactors({ sina })
  const asking = new AbortController()
  const waiting = runInBackground(() => set.query({ symbol: '600519.XSHG' }, asking.signal))
  const chart = set.query({ symbol: '600519.XSHG' })
  asking.abort(new Error('不查了'))
  await expect(waiting).rejects.toThrow('不查了')
  await expect(chart).resolves.toMatchObject({ rows: [] })
  expect(signals).toEqual([asking.signal, undefined])
})
