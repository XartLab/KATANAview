// SPDX-License-Identifier: AGPL-3.0-only
// 龙虎榜 cn.dragonTiger / cn.dragonTigerSeats（#628）：datacenter-web 响应的解析（code=9201 是空、别的非 0 码与没有 result 是失败）、
// 单位与列、同股多条上榜原因保留多行、机构专用席位单独标、日子对不上不冒充、当天傍晚前的空表是 not_ready、翻页、每日存档，
// 以及整个连接器打在假上游上取一次。响应形状照 stock-sdk 的列名与 #447 调研笔记第 3 节，数据是自己写的。不连外网。
import { describe, expect, it } from 'vite-plus/test'
import { WireError } from '@katanaview/market/wire/protocol'
import { type ServiceClock } from '@katanaview/market/wire/clock'
import { startFakeAshare } from '../../dev/fake-ashare.ts'
import { createProvider, UpstreamError } from '../http.ts'
import { createArchive } from './archive.ts'
import { rankSeatRows } from '@katanaview/market/cn-dragon-tiger-derived'
import { createDragonTiger, dailyRow, parseDatacenter, seatRow, seatTradeRow } from './dragon-tiger.ts'
import { ashareAdapter } from './index.ts'

const utc = (text: string) => Date.parse(`${text}Z`)
/** 2026-10-22（周四）北京时间 20:00。 */
const EVENING = utc('2026-10-22T12:00:00')
/** 同一天北京时间 10:00。 */
const MORNING = utc('2026-10-22T02:00:00')
const signal = new AbortController().signal
const clock: ServiceClock = { now: () => EVENING, every: () => () => {} }

const DAILY = {
  SECURITY_CODE: '600519',
  SECUCODE: '600519.SH',
  SECURITY_NAME_ABBR: 'Sample A',
  TRADE_DATE: '2026-10-22 00:00:00',
  EXPLANATION: 'Daily rise deviation above 7%',
  CLOSE_PRICE: 1500.5,
  CHANGE_RATE: 10.01,
  BILLBOARD_NET_AMT: 80_000_000,
  BILLBOARD_BUY_AMT: 380_000_000,
  BILLBOARD_SELL_AMT: 300_000_000,
  BILLBOARD_DEAL_AMT: 680_000_000,
  ACCUM_AMOUNT: 2_000_000_000,
  DEAL_NET_RATIO: 4,
  DEAL_AMOUNT_RATIO: 34,
  TURNOVERRATE: 12.5,
  FREE_MARKET_CAP: 50_000_000_000,
  D1_CLOSE_ADJCHRATE: null,
  D2_CLOSE_ADJCHRATE: null,
  D5_CLOSE_ADJCHRATE: 4.2,
  D10_CLOSE_ADJCHRATE: '-1.1',
}

const SEAT = {
  SECURITY_CODE: '600519',
  TRADE_DATE: '2026-10-22 00:00:00',
  RANK: 1,
  OPERATEDEPT_NAME: 'Institutional seat',
  OPERATEDEPT_CODE: '0',
  BUY_AMT_REAL: 50_000_000,
  BUY_RATIO_TOTAL: 2.5,
  SELL_AMT_REAL: 1_000_000,
  SELL_RATIO_TOTAL: 0.05,
  NET_AMT: 49_000_000,
  EXPLANATION: 'Daily rise deviation above 7%',
}

const ok = (data: unknown[], pages = 1) => ({
  code: 0,
  message: 'ok',
  success: true,
  result: { pages, count: data.length, data },
})
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })

const failureOf = (run: () => unknown) => {
  try {
    run()
  } catch (error) {
    expect(error).toBeInstanceOf(UpstreamError)
    return (error as UpstreamError).failure
  }
  throw new Error('should have thrown')
}

describe('datacenter-web 响应', () => {
  it('code=9201 是空表，不是失败', () => {
    expect(parseDatacenter('R', { code: 9201, message: 'no data', success: false, result: null })).toEqual({
      rows: [],
      pages: 0,
    })
  })

  it('别的非 0 码是失败（原因里带码）；没有 code、没有 result、data 不是数组是格式变了', () => {
    expect(failureOf(() => parseDatacenter('R', { code: 500, message: 'busy', result: null }))).toBe('error')
    expect(() => parseDatacenter('R', { code: 500, message: 'busy', result: null })).toThrow(/500/)
    expect(failureOf(() => parseDatacenter('R', { code: 0, success: true, result: null }))).toBe('format_changed')
    expect(failureOf(() => parseDatacenter('R', { code: 0, success: true }))).toBe('format_changed')
    expect(failureOf(() => parseDatacenter('R', { code: 0, result: { pages: 1, data: 'x' } }))).toBe('format_changed')
    expect(failureOf(() => parseDatacenter('R', { result: { pages: 1, data: [] } }))).toBe('format_changed')
    expect(failureOf(() => parseDatacenter('R', null))).toBe('format_changed')
  })

  it('正常页：行和总页数', () => {
    expect(parseDatacenter('R', ok([DAILY], 3))).toEqual({ rows: [DAILY], pages: 3 })
  })
})

describe('日榜一行', () => {
  it('列照标准定义：金额是元、百分比原样、字符串数字转数；上榜后 1、2 日还没有的是 null，不填 0', () => {
    expect(dailyRow('2026-10-22', DAILY)).toEqual({
      symbol: '600519.XSHG',
      name: 'Sample A',
      reason: 'Daily rise deviation above 7%',
      price: 1500.5,
      changePercent: 10.01,
      netBuyAmount: 80_000_000,
      buyAmount: 380_000_000,
      sellAmount: 300_000_000,
      dealAmount: 680_000_000,
      amount: 2_000_000_000,
      netBuyRatio: 4,
      dealRatio: 34,
      turnoverRate: 12.5,
      floatMarketCap: 50_000_000_000,
      change1d: null,
      change2d: null,
      change5d: 4.2,
      change10d: -1.1,
    })
  })

  it('EXPLANATION 没有时用 EXPLAIN；上榜日不是请求的那天、代码认不出都是失败', () => {
    expect(dailyRow('2026-10-22', { ...DAILY, EXPLANATION: undefined, EXPLAIN: 'Fallback' }).reason).toBe('Fallback')
    expect(failureOf(() => dailyRow('2026-10-21', DAILY))).toBe('format_changed')
    expect(failureOf(() => dailyRow('2026-10-22', { ...DAILY, SECURITY_CODE: '999999' }))).toBe('format_changed')
  })
})

describe('席位一行', () => {
  it('机构专用（营业部代码 0，或名字就叫机构专用）单独标；列名有两套', () => {
    expect(seatRow('2026-10-22', '600519.XSHG', 'buy', SEAT)).toEqual({
      symbol: '600519.XSHG',
      side: 'buy',
      rank: 1,
      seat: 'Institutional seat',
      seatShort: '',
      seatCode: '0',
      institution: true,
      buyAmount: 50_000_000,
      buyRatio: 2.5,
      sellAmount: 1_000_000,
      sellRatio: 0.05,
      netAmount: 49_000_000,
      reason: 'Daily rise deviation above 7%',
      kind: 'institution',
      buyTimes3m: null,
      riseRate3d: null,
    })
    const branch = seatRow('2026-10-22', '600519.XSHG', 'sell', {
      OPERATEDEPT_NAME: 'Sample branch',
      OPERATEDEPT_CODE: '90001',
      BUY: 1,
      SELL: 40_000_000,
      NET: -39_999_999,
      TOTAL_BUYRIO: 0.001,
      TOTAL_SELLRIO: 0.02,
    })
    expect(branch).toMatchObject({
      rank: null,
      institution: false,
      sellAmount: 40_000_000,
      // TOTAL_*RIO 是小数（2026-12-05 实测真实上游），换成百分数：0.02 → 2。
      buyRatio: 0.1,
      sellRatio: 2,
      netAmount: -39_999_999,
      reason: null,
    })
    expect(
      seatRow('2026-10-22', '600519.XSHG', 'buy', {
        OPERATEDEPT_NAME: String.fromCodePoint(0x673a, 0x6784, 0x4e13, 0x7528),
      }).institution,
    ).toBe(true)
  })

  it('类别与战绩（#2663）：北向按名字认；近三月买入上榜次数、上榜后 3 天上涨概率照上游的两列（2026-12-05 实测的列名）', () => {
    const northbound = seatRow('2026-10-22', '600519.XSHG', 'sell', {
      OPERATEDEPT_NAME: String.fromCodePoint(0x6df1, 0x80a1, 0x901a, 0x4e13, 0x7528),
      OPERATEDEPT_CODE: '10634757',
      TOTAL_BUYER_SALESTIMES_3DAY: 875,
      RISE_PROBABILITY_3DAY: 38.4,
    })
    expect(northbound).toMatchObject({ kind: 'northbound', buyTimes3m: 875, riseRate3d: 38.4 })
    const branch = seatRow('2026-10-22', '600519.XSHG', 'buy', {
      OPERATEDEPT_NAME: 'Sample branch',
      OPERATEDEPT_CODE: '10026937',
      TOTAL_BUYER_SALESTIMES_3DAY: 86,
      RISE_PROBABILITY_3DAY: '45.348837209302',
    })
    expect(branch).toMatchObject({ kind: 'branch', buyTimes3m: 86, riseRate3d: 45.348837209302 })
  })

  it('上游没给名次：同一只票、同一边、同一条原因里按金额排，几条原因各自从 1 数（原来会数到 6 以后）', () => {
    const raw = [
      { OPERATEDEPT_NAME: 'A', BUY: 1e6, SELL: 0, EXPLANATION: 'one' },
      { OPERATEDEPT_NAME: 'B', BUY: 3e6, SELL: 0, EXPLANATION: 'one' },
      { OPERATEDEPT_NAME: 'C', BUY: 2e6, SELL: 0, EXPLANATION: 'three' },
      { OPERATEDEPT_NAME: 'D', BUY: 0, SELL: 5e6, EXPLANATION: 'one' },
      { OPERATEDEPT_NAME: 'E', BUY: 0, SELL: 9e6, EXPLANATION: 'one' },
    ]
    const rows = raw.map((item, at) => seatRow('2026-10-22', '600519.XSHG', at < 3 ? 'buy' : 'sell', item))
    expect(rankSeatRows(rows).map((row) => [row.seat, row.rank])).toEqual([
      ['A', 2],
      ['B', 1],
      ['C', 1],
      ['D', 2],
      ['E', 1],
    ])
  })

  it('席位行的上榜日对不上是失败', () => {
    expect(failureOf(() => seatRow('2026-10-21', '600519.XSHG', 'buy', SEAT))).toBe('format_changed')
  })
})

describe('请求与分页', () => {
  const make = (pages: unknown[], now = () => EVENING) => {
    const urls: URL[] = []
    const fetch = (async (input: string | URL) => {
      const url = new URL(input.toString())
      urls.push(url)
      return json(pages[urls.length - 1] ?? pages.at(-1))
    }) as typeof globalThis.fetch
    const provider = createProvider({ name: 'dc', gapMs: 0, fetch, sleep: async () => {} })
    return { urls, dragon: createDragonTiger(provider, { url: 'https://dc.test/get', now }) }
  }

  it('日榜：报表名、列、过滤与排序照 stock-sdk；同股两条上榜原因保留两行；翻页取完', async () => {
    const second = { ...DAILY, EXPLANATION: 'Daily turnover rate above 20%' }
    const { urls, dragon } = make([ok([DAILY], 2), ok([second], 2)])
    const table = await dragon.query('2026-10-22', signal)
    expect(urls.map((url) => url.searchParams.get('pageNumber'))).toEqual(['1', '2'])
    const first = urls[0].searchParams
    expect(first.get('reportName')).toBe('RPT_DAILYBILLBOARD_DETAILSNEW')
    expect(first.get('filter')).toBe("(TRADE_DATE<='2026-10-22')(TRADE_DATE>='2026-10-22')")
    expect(first.get('sortColumns')).toBe('SECURITY_CODE,TRADE_DATE')
    expect(first.get('sortTypes')).toBe('1,-1')
    expect(first.get('columns')).toContain('D10_CLOSE_ADJCHRATE')
    expect(table.rows.map((row) => [row.symbol, row.reason])).toEqual([
      ['600519.XSHG', 'Daily rise deviation above 7%'],
      ['600519.XSHG', 'Daily turnover rate above 20%'],
    ])
    expect(table).toMatchObject({
      dataset: 'cn.dragonTiger',
      asOf: utc('2026-10-22T07:00:00'),
      source: { provider: 'eastmoney' },
    })
  })

  it('日榜里目录外的证券（B 股等）跳过并写在来源里，别的行照给（2026-11-11 真接口整张榜因此判成格式不对）', async () => {
    const { dragon } = make([ok([DAILY, { ...DAILY, SECURITY_CODE: '900948' }], 1)])
    const table = await dragon.query('2026-10-22', signal)
    expect(table.rows.map((row) => row.symbol)).toEqual(['600519.XSHG'])
    expect(table.source.incomplete).toContain('900948')
  })

  it('席位：买入榜和卖出榜各一张报表，过滤是代码加上榜日，买在前卖在后，卖出榜的名次自己数', async () => {
    const { urls, dragon } = make([
      ok([SEAT, { ...SEAT, RANK: undefined, OPERATEDEPT_NAME: 'Branch', OPERATEDEPT_CODE: '90001' }]),
      ok([{ ...SEAT, RANK: undefined, OPERATEDEPT_NAME: 'Seller', OPERATEDEPT_CODE: '90002' }]),
    ])
    const table = await dragon.seats('2026-10-22', '600519.XSHG', signal)
    expect(urls.map((url) => url.searchParams.get('reportName'))).toEqual([
      'RPT_BILLBOARD_DAILYDETAILSBUY',
      'RPT_BILLBOARD_DAILYDETAILSSELL',
    ])
    expect(urls[0].searchParams.get('filter')).toBe(`(SECURITY_CODE="600519")(TRADE_DATE='2026-10-22')`)
    expect(table.rows.map((row) => [row.side, row.rank, row.institution])).toEqual([
      ['buy', 1, true],
      ['buy', 2, false],
      ['sell', 1, false],
    ])
  })

  it('全日席位（#2463 → #2663）：买入榜、卖出榜各一次、不带代码只按日过滤（2026-12-05 实测可行），按票分组；日榜上有、席位里没有的票写进 incomplete、不存档', async () => {
    const other = { ...DAILY, SECURITY_CODE: '300750', SECUCODE: '300750.SZ' }
    const seatOf = (code: string, name: string, buy: number, sell: number) => ({
      SECURITY_CODE: code,
      TRADE_DATE: '2026-10-22 00:00:00',
      OPERATEDEPT_NAME: name,
      OPERATEDEPT_CODE: name === 'Institutional seat' ? '0' : '9' + name.length,
      BUY: buy,
      SELL: sell,
      NET: buy - sell,
      EXPLANATION: DAILY.EXPLANATION,
    })
    const { urls, dragon } = make([
      ok([DAILY, other, { ...DAILY, SECURITY_CODE: '000001' }]),
      ok([seatOf('600519', 'Institutional seat', 5e7, 0), seatOf('600519', 'Branch', 1e7, 0)]),
      // 目录外的证券（B 股）在席位里也跳过，不让整张表倒。
      ok([seatOf('600519', 'Seller', 0, 4e7), seatOf('900948', 'B share', 0, 1)]),
    ])
    const table = await dragon.day('2026-10-22', signal)
    const seatCalls = urls.filter((url) => url.searchParams.get('reportName')?.startsWith('RPT_BILLBOARD_DAILYDETAILS'))
    expect(seatCalls.map((url) => [url.searchParams.get('reportName'), url.searchParams.get('filter')])).toEqual([
      ['RPT_BILLBOARD_DAILYDETAILSBUY', "(TRADE_DATE='2026-10-22')"],
      ['RPT_BILLBOARD_DAILYDETAILSSELL', "(TRADE_DATE='2026-10-22')"],
    ])
    expect(table.rows.map((row) => [row.symbol, row.seat, row.buyRank, row.sellRank])).toEqual([
      ['600519.XSHG', 'Institutional seat', 1, null],
      ['600519.XSHG', 'Branch', 2, null],
      ['600519.XSHG', 'Seller', null, 1],
    ])
    expect(table.source.incomplete).toContain('300750.XSHE')
    expect(table.source.incomplete).toContain('000001.XSHE')
  })

  it('席位透视（#2663）：营业部明细报表按代码与近 30 个自然日过滤，新的在前；同一天同一只票几条原因数一样的只留一条；不写营业部不发请求', async () => {
    // 列名与写法照 2026-12-05 实测的 RPT_OPERATEDEPT_TRADE_DETAILSNEW 一行（金额、名称换成了自己写的）。
    const trade = {
      OPERATEDEPT_CODE: '10025080',
      OPERATEDEPT_NAME: 'Sample branch',
      TRADE_DATE: '2026-10-22 00:00:00',
      SECURITY_CODE: '300366',
      SECUCODE: '300366.SZ',
      SECURITY_NAME_ABBR: 'Sample B',
      ACT_BUY: 42_157_470,
      ACT_SELL: 2_732_649,
      NET_AMT: 39_424_821,
      EXPLANATION: 'Daily rise above 15%',
      CHANGE_RATE: 20,
      D1_CLOSE_ADJCHRATE: null,
    }
    const { urls, dragon } = make([
      ok([
        trade,
        { ...trade, EXPLANATION: 'Three-day deviation above 30%' },
        { ...trade, TRADE_DATE: '2026-10-21 00:00:00', SECURITY_CODE: '900948' },
      ]),
    ])
    expect((await dragon.seatTrades('2026-10-22', undefined, signal)).rows).toEqual([])
    expect(urls).toHaveLength(0)
    const table = await dragon.seatTrades('2026-10-22', '10025080', signal)
    expect(urls[0]!.searchParams.get('reportName')).toBe('RPT_OPERATEDEPT_TRADE_DETAILSNEW')
    expect(urls[0]!.searchParams.get('filter')).toBe(
      `(OPERATEDEPT_CODE="10025080")(TRADE_DATE<='2026-10-22')(TRADE_DATE>='2026-09-22')`,
    )
    expect(table.rows).toEqual([
      {
        date: '2026-10-22',
        symbol: '300366.XSHE',
        name: 'Sample B',
        reason: 'Daily rise above 15%',
        changePercent: 20,
        buyAmount: 42_157_470,
        sellAmount: 2_732_649,
        netAmount: 39_424_821,
        seat: 'Sample branch',
        seatCode: '10025080',
      },
    ])
    expect(table.source.incomplete).toContain('900948')
    expect(seatTradeRow({ ...trade, SECURITY_CODE: '900948' })).toBeNull()
  })

  it('全日席位：日榜有票、席位一只都没有是失败，不回空表', async () => {
    const { dragon } = make([ok([DAILY]), ok([]), ok([])])
    const error = await dragon.day('2026-10-22', signal).catch((caught) => caught)
    expect(error).toBeInstanceOf(UpstreamError)
  })

  it('空表：往日的 9201 是空表；当天傍晚 18:00 前的空表是 not_ready（龙虎榜还没出），不说成没人上榜', async () => {
    const empty = { code: 9201, message: 'no data', success: false, result: null }
    const past = await make([empty]).dragon.query('2026-10-21', signal)
    expect(past.rows).toEqual([])
    const evening = await make([empty]).dragon.query('2026-10-22', signal)
    expect(evening.rows).toEqual([])
    const early = await make([empty], () => MORNING)
      .dragon.query('2026-10-22', signal)
      .catch((caught) => caught)
    expect(early).toBeInstanceOf(WireError)
    expect((early as WireError).reason?.code).toBe('not_ready')
  })

  it('周末、还没到的日子不发请求', async () => {
    const { urls, dragon } = make([ok([])])
    const weekend = await dragon.query('2026-10-17', signal).catch((caught) => caught)
    expect((weekend as WireError).reason?.code).toBe('non_trading_day')
    const future = await dragon.query('2026-10-27', signal).catch((caught) => caught)
    expect((future as WireError).reason?.code).toBe('not_ready')
    expect(urls).toHaveLength(0)
  })

  it('定了的那天先读存档：第二次不再问上游', async () => {
    const { urls, dragon } = make([ok([DAILY])])
    const first = await dragon.query('2026-10-22', signal)
    const again = await dragon.query('2026-10-22', signal)
    expect(again).toEqual(first)
    expect(urls).toHaveLength(1)
  })
})

describe('当天 18:00 前不入存档', () => {
  const AFTERNOON = utc('2026-10-22T08:00:00') // 北京时间 16:00，已过 15:05 但龙虎榜未必出齐

  it('16:00 上游只有一行：返回给调用方但不存档，每日任务 not_ready；18:00 后再取才存下（四列后续涨幅存 null）', async () => {
    let at = AFTERNOON
    let calls = 0
    const fetch = (async () => {
      calls++
      return json(ok([DAILY]))
    }) as typeof globalThis.fetch
    const provider = createProvider({ name: 'dc', gapMs: 0, fetch, sleep: async () => {} })
    const archive = createArchive({ now: () => at })
    const dragon = createDragonTiger(provider, { url: 'https://dc.test/get', now: () => at, archive })

    const early = await dragon.query('2026-10-22', signal)
    expect(early.rows).toHaveLength(1)
    // 可用时刻是取到的时刻（16:00），不是收盘 15:00；收盘时刻留在 asOf
    expect(early.asOf).toBe(utc('2026-10-22T07:00:00'))
    expect(early.availableAt).toBe(AFTERNOON)
    expect(await archive.read('2026-10-22', 'cn.dragonTiger')).toBeNull()

    const job = await dragon.archiveDaily('2026-10-22').catch((caught) => caught)
    expect((job as WireError).reason?.code).toBe('not_ready')
    expect(await archive.read('2026-10-22', 'cn.dragonTiger')).toBeNull()
    expect(calls).toBe(1)

    at = utc('2026-10-22T10:30:00') // 18:30
    const late = await dragon.archiveDaily('2026-10-22')
    const stored = await archive.read('2026-10-22', 'cn.dragonTiger')
    expect(stored).toEqual(late)
    expect(late.availableAt).toBe(at)
    expect(late.availableAt).toBeGreaterThanOrEqual(utc('2026-10-22T10:00:00'))
    expect(late.availableAt).toBeGreaterThan(late.asOf)
    expect(stored?.rows[0]).toMatchObject({ symbol: '600519.XSHG', change1d: null, change10d: null })
    // 存档读取（第二次）仍是 null
    const again = await dragon.query('2026-10-22', signal)
    expect(again.rows[0]).toMatchObject({ change1d: null, change2d: null, change5d: null, change10d: null })
    expect(calls).toBe(2)
  })

  it('席位的可用时刻也是取到的时刻，不是收盘', async () => {
    const fetch = (async () => json(ok([SEAT]))) as typeof globalThis.fetch
    const provider = createProvider({ name: 'dc', gapMs: 0, fetch, sleep: async () => {} })
    const dragon = createDragonTiger(provider, { url: 'https://dc.test/get', now: () => AFTERNOON })
    const table = await dragon.seats('2026-10-22', '600519.XSHG', signal)
    expect(table.availableAt).toBe(AFTERNOON)
    expect(table.asOf).toBe(utc('2026-10-22T07:00:00'))
  })
})

describe('连接器', () => {
  it('能力声明里有两个龙虎榜数据集；取日榜（同股两条原因两行）；参数不对拒绝', async () => {
    const fake = await startFakeAshare({ now: () => EVENING })
    try {
      const adapter = ashareAdapter({ endpoints: fake.endpoints, now: () => EVENING })
      expect(adapter.info().datasets?.map((spec) => spec.id)).toEqual(
        expect.arrayContaining(['cn.dragonTiger', 'cn.dragonTigerSeats']),
      )
      const source = adapter.open(clock)
      const board = await source.query!('cn.dragonTiger', {}, signal)
      expect(board.rows.map((row) => [row.symbol, row.reason, row.netBuyAmount])).toEqual([
        ['300750.XSHE', 'Daily rise deviation above 7%', -50_000_000],
        ['600519.XSHG', 'Daily rise deviation above 7%', 80_000_000],
        ['600519.XSHG', 'Daily turnover rate above 20%', 80_000_000],
      ])
      const missing = await source.query!('cn.dragonTigerSeats', {}, signal).catch((caught) => caught)
      expect((missing as WireError).code).toBe('invalid_request')
      const wrongVenue = await source.query!('cn.dragonTigerSeats', { symbol: '600519.XSHE' }, signal).catch((c) => c)
      expect((wrongVenue as WireError).code).toBe('invalid_request')
      expect(fake.requests.filter((path) => path.startsWith('/emdc/'))).toHaveLength(1)
    } finally {
      await fake.close()
    }
  })

  it('取一只票的席位：买入榜在前、卖出榜在后，机构专用单独标', async () => {
    const fake = await startFakeAshare({ now: () => EVENING })
    try {
      const source = ashareAdapter({ endpoints: fake.endpoints, now: () => EVENING }).open(clock)
      const seats = await source.query!('cn.dragonTigerSeats', { symbol: '600519.XSHG' }, signal)
      expect(seats.rows.map((row) => [row.side, row.rank, row.institution])).toEqual([
        ['buy', 1, true],
        ['buy', 2, false],
        ['sell', 1, false],
      ])
    } finally {
      await fake.close()
    }
  }, 90_000)

  it('上游回错误码、没有 result：失败带原因，不是空表', async () => {
    for (const [body, code] of [
      [{ code: 500, message: 'busy', result: null }, 'error'],
      [{ code: 0, success: true, result: null }, 'format_changed'],
    ] as const) {
      const fetch = (async () => json(body)) as unknown as typeof globalThis.fetch
      const source = ashareAdapter({ fetch, now: () => EVENING }).open(clock)
      const error = await source.query!('cn.dragonTiger', { date: '2026-10-22' }, signal).catch((caught) => caught)
      expect(error).toBeInstanceOf(WireError)
      expect((error as WireError).code).toBe('source_error')
      expect((error as WireError).reason?.code).toBe(code)
    }
  })
})

describe('全日席位取得慢、取不到（#3124）', () => {
  /** 日榜照给；两张席位报表交给 seats 回。 */
  const make = (seats: () => Promise<Response>) => {
    const asked: string[] = []
    const fetch = (async (input: string | URL) => {
      const url = new URL(input.toString())
      if (!url.searchParams.get('reportName')!.startsWith('RPT_BILLBOARD_DAILYDETAILS')) return json(ok([DAILY]))
      asked.push(url.searchParams.get('sortColumns')!)
      return seats()
    }) as typeof globalThis.fetch
    const provider = createProvider({ name: 'dc', gapMs: 0, fetch, sleep: async () => {} })
    return {
      asked,
      dragon: createDragonTiger(provider, { url: 'https://dc.test/get', now: () => EVENING, patience: 20 }),
    }
  }

  it('席位按 BUY、SELL 排序：上游没有 BUY_AMT_REAL 这一列，按它排整张报错', async () => {
    const { asked, dragon } = make(async () => json(ok([SEAT])))
    await dragon.seats('2026-10-22', '600519.XSHG', signal)
    expect(asked).toEqual(['BUY', 'SELL'])
  })

  it('席位还在取：上榜的票先出来，写明取到几只；同一天只跑一份', async () => {
    const { asked, dragon } = make(() => new Promise(() => {}))
    const stocks = await dragon.stocks('2026-10-22')
    expect(stocks.rows).toHaveLength(1)
    expect(stocks.source.incomplete).toContain('0 / 1')
    await expect(dragon.day('2026-10-22')).rejects.toThrow('0 / 1')
    expect(asked).toHaveLength(1)
  })

  it('上游连着失败被停一阵：不把剩下的票接着问成没取到，写明先坏在哪；缓过来再问就补齐', async () => {
    let at = EVENING
    let broken = true
    let asked = 0
    const listed = Array.from({ length: 20 }, (_, index) => ({ ...DAILY, SECURITY_CODE: String(600000 + index) }))
    const fetch = (async (input: string | URL) => {
      const params = new URL(input.toString()).searchParams
      if (!params.get('reportName')!.startsWith('RPT_BILLBOARD_DAILYDETAILS')) return json(ok(listed))
      asked++
      if (broken) return new Response('', { status: 502 })
      // 不带代码是一次取全天（#2663）：每只票都有席位。
      const whole = !params.get('filter')!.includes('SECURITY_CODE')
      return json(ok(whole ? listed.map(({ SECURITY_CODE }) => ({ ...SEAT, SECURITY_CODE })) : [SEAT]))
    }) as typeof globalThis.fetch
    const provider = createProvider({
      name: 'dc',
      gapMs: 0,
      failLimit: 3,
      coolMs: 60_000,
      fetch,
      now: () => at,
      sleep: async () => {},
    })
    let tried = 0
    const counted: typeof provider = {
      ...provider,
      request: (url, parse, options) => {
        if (url.includes('RPT_BILLBOARD_DAILYDETAILS')) tried++
        return provider.request(url, parse, options)
      },
    }
    const dragon = createDragonTiger(counted, { url: 'https://dc.test/get', now: () => at })
    await expect(dragon.day('2026-10-22')).rejects.toThrow(/一只都没取到（20 只）.*502/)
    expect(asked).toBeLessThan(10)
    // 请求口停了以后，剩下的十几只连试都不试。
    expect(tried).toBeLessThanOrEqual(3)
    broken = false
    at += 60_001
    const table = await dragon.day('2026-10-22')
    expect(table.source.incomplete).toBeUndefined()
  })

  it('有一只没取到：不进存档，但留着给下一次；过 5 分钟只补缺的那只，补齐了才存', async () => {
    let at = EVENING
    let broken = true
    const asked: string[] = []
    const other = { ...DAILY, SECURITY_CODE: '000001', SECUCODE: '000001.SZ' }
    const fetch = (async (input: string | URL) => {
      const params = new URL(input.toString()).searchParams
      if (!params.get('reportName')!.startsWith('RPT_BILLBOARD_DAILYDETAILS')) return json(ok([DAILY, other]))
      const code = /SECURITY_CODE="(\d+)"/.exec(params.get('filter')!)![1]!
      asked.push(code)
      if (code === '000001' && broken) return json({ success: false, code: 1, message: 'x' })
      return json(ok([{ ...SEAT, SECURITY_CODE: code }]))
    }) as typeof globalThis.fetch
    const provider = createProvider({ name: 'dc', gapMs: 0, fetch, sleep: async () => {} })
    const archive = createArchive({ now: () => at })
    const dragon = createDragonTiger(provider, { url: 'https://dc.test/get', now: () => at, archive })

    expect((await dragon.day('2026-10-22')).source.incomplete).toContain('000001')
    const once = asked.length
    // 5 分钟之内再问：给留着的那份，不再打上游。
    expect((await dragon.day('2026-10-22')).source.incomplete).toContain('000001')
    expect(asked).toHaveLength(once)
    expect(await archive.read('2026-10-22', 'cn.dragonTigerDay')).toBeNull()

    broken = false
    at += 5 * 60_000
    expect((await dragon.day('2026-10-22')).source.incomplete).toBeUndefined()
    expect(new Set(asked.slice(once))).toEqual(new Set(['000001']))
    expect(await archive.read('2026-10-22', 'cn.dragonTigerDay')).not.toBeNull()
  })

  it('一只席位都没取到：一分钟内再问直接回原因，不再整批打上游；过了才重取', async () => {
    let at = EVENING
    let broken = true
    let asked = 0
    const fetch = (async (input: string | URL) => {
      const params = new URL(input.toString()).searchParams
      if (!params.get('reportName')!.startsWith('RPT_BILLBOARD_DAILYDETAILS')) return json(ok([DAILY]))
      asked++
      return broken ? json({ success: false, code: 1, message: 'x' }) : json(ok([SEAT]))
    }) as typeof globalThis.fetch
    const provider = createProvider({ name: 'dc', gapMs: 0, fetch, sleep: async () => {} })
    const dragon = createDragonTiger(provider, { url: 'https://dc.test/get', now: () => at })
    await expect(dragon.day('2026-10-22')).rejects.toThrow('一只都没取到')
    const once = asked
    expect(once).toBeGreaterThan(0)
    await expect(dragon.day('2026-10-22')).rejects.toThrow('一只都没取到')
    expect(asked).toBe(once)
    broken = false
    at += 60_000
    expect((await dragon.day('2026-10-22')).source.incomplete).toBeUndefined()
  })
})
