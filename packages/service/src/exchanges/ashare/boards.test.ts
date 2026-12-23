// SPDX-License-Identifier: AGPL-3.0-only
// 板块行情与涨跌分布（#629）：解析（字段对应、排名、十一档的分法、三个综指相加）、取不到的几种原因、翻页，
// 以及整个连接器打在假上游上取一次。不连外网。
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { CN_BOARDS, CN_BREADTH } from '@katanaview/market/wire/cn/boards'
import { WireError } from '@katanaview/market/wire/protocol'
import { type ServiceClock } from '@katanaview/market/wire/clock'
import { startFakeAshare, type FakeAshare } from '../../dev/fake-ashare.ts'
import { createProvider, UpstreamError } from '../http.ts'
import { createBoards, parseBoardsPage, parseFenbu, parseUlist, rankBoards } from './boards.ts'
import { ashareAdapter, ashareInfo } from './index.ts'

const utc = (text: string) => Date.parse(`${text}Z`)
/** 2026-10-22（周四）北京时间 20:00。 */
const EVENING = utc('2026-10-22T12:00:00')
const signal = new AbortController().signal
const clock: ServiceClock = { now: () => EVENING, every: () => () => {} }

let fake: FakeAshare | undefined
afterEach(async () => {
  await fake?.close()
  fake = undefined
})

async function reasonOf(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  )
  expect(error).toBeInstanceOf(WireError)
  return { code: (error as WireError).code, reason: (error as WireError).reason?.code }
}

/** 2026-10-26 17:50（北京时间）真接口取到的分布（getTopicZDFenBu 的 data.fenbu 原样）。 */
const FENBU_20261026 = [
  { '-1': 878 },
  { '-10': 51 },
  { '-11': 26 },
  { '-2': 713 },
  { '-3': 491 },
  { '-4': 355 },
  { '-5': 214 },
  { '-6': 135 },
  { '-7': 85 },
  { '-8': 70 },
  { '-9': 32 },
  { '0': 145 },
  { '1': 846 },
  { '10': 22 },
  { '11': 55 },
  { '2': 623 },
  { '3': 310 },
  { '4': 153 },
  { '5': 69 },
  { '6': 46 },
  { '7': 25 },
  { '8': 19 },
  { '9': 12 },
]

describe('解析', () => {
  it('板块：字段照 stock-sdk 的对应，按涨跌幅从高到低排、rank 从 1 起，领涨股是「-」当没有', () => {
    const page = parseBoardsPage({
      rc: 0,
      data: {
        total: 2,
        diff: [
          {
            f2: 1012.5,
            f3: 1.25,
            f4: 12.5,
            f8: 2.1,
            f12: 'BK0475',
            f14: '银行',
            f20: 9e12,
            f104: 30,
            f105: 12,
            f128: '-',
            f136: '-',
          },
          {
            f2: 2050,
            f3: 3.5,
            f4: 69.3,
            f8: 4.2,
            f12: 'BK1036',
            f14: '半导体',
            f20: 5e12,
            f104: 80,
            f105: 5,
            f128: '中芯国际',
            f136: 10.01,
          },
        ],
      },
    })
    expect(page.total).toBe(2)
    const rows = rankBoards(page.items)
    expect(rows).toEqual([
      {
        rank: 1,
        code: 'BK1036',
        name: '半导体',
        price: 2050,
        change: 69.3,
        changePercent: 3.5,
        marketCap: 5e12,
        turnoverRate: 4.2,
        rising: 80,
        falling: 5,
        leader: '中芯国际',
        leaderChangePercent: 10.01,
        sectorKey: '半导体',
      },
      {
        rank: 2,
        code: 'BK0475',
        name: '银行',
        price: 1012.5,
        change: 12.5,
        changePercent: 1.25,
        marketCap: 9e12,
        turnoverRate: 2.1,
        rising: 30,
        falling: 12,
        leader: null,
        leaderChangePercent: null,
        sectorKey: '银行',
      },
    ])
    for (const row of rows) expect(Object.keys(row).sort()).toEqual(CN_BOARDS.fields.map((field) => field.name).sort())
  })

  it('板块：rc 不是 0 是失败，data 为 null 是空页，diff 不是数组是格式变了', () => {
    expect(() => parseBoardsPage({ rc: 102, data: null })).toThrow(UpstreamError)
    expect(parseBoardsPage({ rc: 0, data: null })).toEqual({ total: 0, items: [] })
    expect(() => parseBoardsPage({ rc: 0, data: { total: 1, diff: {} } })).toThrow(
      expect.objectContaining({ failure: 'format_changed' }),
    )
  })

  it('涨跌分布：二十三个键并成十一档（±11 涨跌停，±8–10 是 7% 以上，±6–7、±4–5、±1–3，0 平盘）', () => {
    expect(parseFenbu('2026-10-26', { rc: 0, data: { qdate: 20261026, fenbu: FENBU_20261026 } })).toEqual({
      kind: 'bins',
      bins: {
        limitUp: 55,
        upOver7: 19 + 12 + 22,
        up5To7: 46 + 25,
        up3To5: 153 + 69,
        up0To3: 846 + 623 + 310,
        flat: 145,
        down0To3: 878 + 713 + 491,
        down3To5: 355 + 214,
        down5To7: 135 + 85,
        downOver7: 70 + 32 + 51,
        limitDown: 26,
      },
    })
  })

  it('涨跌分布：qdate 对不上是别的日子；rc 不是 0、键认不出是失败', () => {
    expect(parseFenbu('2026-10-26', { rc: 0, data: { qdate: 20261023, fenbu: FENBU_20261026 } })).toEqual({
      kind: 'otherDay',
      qdate: '20261023',
    })
    expect(() => parseFenbu('2026-10-26', { rc: 205, data: null })).toThrow(UpstreamError)
    expect(() => parseFenbu('2026-10-26', { rc: 0, data: { qdate: 20261026, fenbu: [{ '12': 3 }] } })).toThrow(
      expect.objectContaining({ failure: 'format_changed' }),
    )
  })

  it('涨跌家数：三个综指相加；少一个或缺数是失败，不拿两个交易所的数冒充全市场', () => {
    const diff = [
      { f104: 1, f105: 2, f106: 3, f6: 10 },
      { f104: 4, f105: 5, f106: 6, f6: 20 },
      { f104: 7, f105: 8, f106: 9, f6: 30 },
    ]
    expect(parseUlist({ rc: 0, data: { total: 3, diff } })).toEqual({
      rising: 12,
      unchanged: 18,
      falling: 15,
      amount: 60,
    })
    expect(() => parseUlist({ rc: 0, data: { total: 2, diff: diff.slice(0, 2) } })).toThrow(UpstreamError)
    expect(() => parseUlist({ rc: 0, data: { total: 3, diff: [...diff.slice(0, 2), { f104: '-' }] } })).toThrow(
      UpstreamError,
    )
  })
})

describe('取数', () => {
  it('板块翻页：第一页给总数，取到总数就停；列表为空是失败', async () => {
    const urls: string[] = []
    const items = Array.from({ length: 150 }, (_, index) => ({ f12: `BK${1000 + index}`, f3: index }))
    const fetch = (async (input: string | URL) => {
      const url = new URL(input.toString())
      urls.push(url.search)
      const page = Number(url.searchParams.get('pn'))
      const diff = items.slice((page - 1) * 100, page * 100)
      return new Response(JSON.stringify({ rc: 0, data: diff.length ? { total: 150, diff } : null }))
    }) as typeof globalThis.fetch
    const provider = createProvider({ name: 'test', gapMs: 0, fetch })
    const boards = createBoards({ topic: provider, quote: provider, counts: provider }, { now: () => EVENING })
    const table = await boards.boards('industry', signal)
    expect(table.rows).toHaveLength(150)
    expect(table.rows[0]).toMatchObject({ rank: 1, code: 'BK1149' })
    expect(urls).toHaveLength(2)
    expect(new URLSearchParams(urls[0]).get('fs')).toBe('m:90 t:2 f:!50')

    const empty = (async () => new Response(JSON.stringify({ rc: 0, data: null }))) as typeof globalThis.fetch
    const blank = createProvider({ name: 'test', gapMs: 0, fetch: empty })
    const none = createBoards({ topic: blank, quote: blank, counts: blank }, { now: () => EVENING })
    await expect(none.boards('concept', signal)).rejects.toBeInstanceOf(UpstreamError)
  })

  it('涨跌分布只有最近一个交易日：往日是 source_unsupported，没到的是 not_ready，周末写了日期是 non_trading_day，09:25 前写了当天是 not_ready', async () => {
    const at = (time: number) => ashareAdapter({ now: () => time, fetch: undefined }).open(clock)
    expect(await reasonOf(at(EVENING).query!('cn.breadth', { date: '2026-10-21' }, signal))).toEqual({
      code: 'source_error',
      reason: 'source_unsupported',
    })
    expect(await reasonOf(at(EVENING).query!('cn.breadth', { date: '2026-10-23' }, signal))).toEqual({
      code: 'source_error',
      reason: 'not_ready',
    })
    // 2026-10-24 是周六。
    expect(await reasonOf(at(utc('2026-10-24T04:00:00')).query!('cn.breadth', { date: '2026-10-24' }, signal))).toEqual(
      {
        code: 'source_error',
        reason: 'non_trading_day',
      },
    )
    expect(await reasonOf(at(utc('2026-10-22T01:00:00')).query!('cn.breadth', { date: '2026-10-22' }, signal))).toEqual(
      {
        code: 'source_error',
        reason: 'not_ready',
      },
    )
    expect(await reasonOf(at(EVENING).query!('cn.boards', {}, signal))).toEqual({
      code: 'invalid_request',
      reason: undefined,
    })
  })

  // 东方财富那一个请求口两次之间至少 1.2 秒（index.ts），每条测试的请求数控制在三个以内。
  it('连接器打在假上游上：能力声明有两项；板块按类型取', async () => {
    expect(ashareInfo().datasets!.map((spec) => spec.id)).toEqual(expect.arrayContaining(['cn.boards', 'cn.breadth']))
    fake = await startFakeAshare({ now: () => EVENING })
    const source = ashareAdapter({ endpoints: fake.endpoints, now: () => EVENING }).open(clock)
    const concept = await source.query!('cn.boards', { type: 'concept' }, signal)
    expect(concept.rows.map((row) => [row.rank, row.code, row.leader])).toEqual([
      [1, 'BK0002', 'Fake 300750'],
      [2, 'BK0001', 'Fake 600519'],
      [3, 'BK0003', null],
    ])
    expect(concept.asOf).toBe(Math.floor(EVENING / 1000) * 1000)
    const industry = await source.query!('cn.boards', { type: 'industry' }, signal)
    expect(industry.rows.map((row) => row.code)).toEqual(['BK0103', 'BK0102', 'BK0101'])
  })

  it('周末不写日期：取上一个交易日（周五）收盘的涨跌分布，不报「不是交易日」', async () => {
    // 真上游验证 2026-11-14（周六）：看板状态条的涨跌家数与成交额报「不是交易日」，而上游回的就是周五的分布。
    const saturday = utc('2026-10-24T04:00:00') // 2026-10-24 周六，北京时间 12:00
    fake = await startFakeAshare({ now: () => saturday })
    const source = ashareAdapter({ endpoints: fake.endpoints, now: () => saturday }).open(clock)
    const breadth = await source.query!('cn.breadth', {}, signal)
    expect(breadth.rows[0].date).toBe('2026-10-23')
    expect(breadth.asOf).toBe(utc('2026-10-23T07:00:00'))
    expect(await reasonOf(source.query!('cn.breadth', { date: '2026-10-22' }, signal))).toEqual({
      code: 'source_error',
      reason: 'source_unsupported',
    })
  })

  it('连接器打在假上游上：涨跌分布一行，十一档和三所家数各自原样', async () => {
    fake = await startFakeAshare({ now: () => EVENING })
    const source = ashareAdapter({ endpoints: fake.endpoints, now: () => EVENING }).open(clock)
    const breadth = await source.query!('cn.breadth', {}, signal)
    expect(breadth.asOf).toBe(utc('2026-10-22T07:00:00'))
    expect(breadth.rows).toEqual([
      {
        date: '2026-10-22',
        // 假上游第 i 个键是 k = i − 11，只数是 k + 21。
        limitUp: 32,
        upOver7: 29 + 30 + 31,
        up5To7: 27 + 28,
        up3To5: 25 + 26,
        up0To3: 22 + 23 + 24,
        flat: 21,
        down0To3: 20 + 19 + 18,
        down3To5: 17 + 16,
        down5To7: 15 + 14,
        downOver7: 13 + 12 + 11,
        limitDown: 10,
        rising: 2850,
        unchanged: 150,
        falling: 2200,
        amount: 1_220_000_000_000,
      },
    ])
    expect(Object.keys(breadth.rows[0]).sort()).toEqual(CN_BREADTH.fields.map((field) => field.name).sort())
  })

  it('涨跌分布在刷新间隔（60 秒）里共用一次：几格同时要只问一次上游；失败的不留，下一次重取', async () => {
    // #1801：2026-11-12 真上游下「综合看盘」一开，市场广度与情绪格同时取了 7 次，每次都占 push2ex 一个请求。
    fake = await startFakeAshare({ now: () => EVENING })
    const source = ashareAdapter({ endpoints: fake.endpoints, now: () => EVENING }).open(clock)
    const fenbu = () => fake!.requests.filter((path) => path.startsWith('/emtopic/getTopicZDFenBu'))
    const tables = await Promise.all(Array.from({ length: 7 }, () => source.query!('cn.breadth', {}, signal)))
    expect(new Set(tables).size).toBe(1)
    expect(fenbu()).toHaveLength(1)
    await source.query!('cn.breadth', {}, signal)
    expect(fenbu()).toHaveLength(1)
  })

  it('家数那一半取不到，整张表就是失败，不回只有分布的半张；失败的不留，下一次重取', async () => {
    fake = await startFakeAshare({ now: () => EVENING })
    const source = ashareAdapter({ endpoints: fake.endpoints, now: () => EVENING }).open(clock)
    fake.fail('emulist', 500)
    expect((await reasonOf(source.query!('cn.breadth', {}, signal))).code).toBe('source_error')
    fake.fail('emulist', null)
    expect((await source.query!('cn.breadth', {}, signal)).rows).toHaveLength(1)
  })

  it('板块列表（clist）连败熔断后，家数（ulist.np）照样取得到：两个接口不共用请求口', async () => {
    // 真上游验证 2026-11-14：clist 回 502 连败三次、push2 的口熔断，push2delay 的 ulist.np 本来回得好好的，涨跌家数与总成交额却跟着一起取不到。
    fake = await startFakeAshare({ now: () => EVENING })
    const source = ashareAdapter({ endpoints: fake.endpoints, now: () => EVENING }).open(clock)
    fake.fail('emclist', 502)
    for (let attempt = 0; attempt < 4; attempt++)
      await reasonOf(source.query!('cn.boards', { type: 'concept' }, signal))
    expect((await source.query!('cn.breadth', {}, signal)).rows).toHaveLength(1)
  }, 30_000)
})
