// SPDX-License-Identifier: AGPL-3.0-only
// 腾讯的板块行情（#3124）：字段与单位（拿真实响应对）、属性类不进榜、翻页时串页与缺页、时刻，以及整个连接器打在假上游上。不连外网。
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { CN_BOARDS } from '@katanaview/market/wire/cn/boards'
import { type ServiceClock } from '@katanaview/market/wire/clock'
import { startFakeAshare, type FakeAshare } from '../../dev/fake-ashare.ts'
import { UpstreamError } from '../http.ts'
import { ashareAdapter, ashareInfo } from './index.ts'
import fixture from './tencent-boards.fixture.json' with { type: 'json' }
import { boardRows, createTencentBoards, memberRows, parseQuoteTime, parseRankPage } from './tencent-boards.ts'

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

describe('解析', () => {
  it('一行的字段与单位：总市值亿元换成元，zgb 拆成上涨家数与成分数，领涨股带编号', () => {
    const rows = boardRows(parseRankPage(fixture.industry).items)
    expect(rows[0]).toEqual({
      rank: 1,
      code: 'pt01801125',
      name: '白酒Ⅱ',
      price: 41532.1,
      change: 136.33,
      changePercent: 0.33,
      marketCap: 2_804_885_000_000,
      turnoverRate: 0.82,
      rising: 4,
      members: 19,
      leader: '泸州老窖',
      leaderSymbol: '000568.XSHE',
      leaderChangePercent: 2.37,
    })
    expect(rows.map((row) => [row.rank, row.name])).toEqual([
      [1, '白酒Ⅱ'],
      [2, '汽车零部件'],
      [3, '汽车服务'],
    ])
    for (const row of rows) expect(Object.keys(row).sort()).toEqual(CN_BOARDS.fields.map((field) => field.name).sort())
  })

  it('缺的数写 null，不当成 0；没有涨跌幅的排最后', () => {
    const rows = boardRows([
      { code: 'a', name: 'A', zdf: '', zgb: '--', zsz: '-', lzg: null },
      { code: 'b', name: 'B', zdf: '-3.00' },
    ])
    expect(rows.map((row) => row.code)).toEqual(['b', 'a'])
    expect(rows[1]).toMatchObject({ changePercent: null, rising: null, members: null, marketCap: null, leader: null })
  })

  it('错误码、没有名单、行里没有编号都是失败', () => {
    expect(() => parseRankPage({ code: 1, msg: 'busy' })).toThrow(/错误码 1/)
    expect(() => parseRankPage({ code: 0, data: { total: 1 } })).toThrow(
      expect.objectContaining({ failure: 'format_changed' }),
    )
    expect(() => parseRankPage({ code: 0, data: { total: 1, rank_list: [{ name: 'A' }] } })).toThrow(UpstreamError)
  })

  it('时刻是北京时间：20261225150300 是 07:03 UTC；读不出是失败，不拿本机时间顶', () => {
    const line = (stamp: string) => `v_pt01801120="${Array.from({ length: 30 }, () => '').join('~')}~${stamp}~1.5";`
    expect(parseQuoteTime(line('20261225150300'))).toBe(utc('2026-12-25T07:03:00'))
    expect(() => parseQuoteTime('v_pv_none_match="1";')).toThrow(UpstreamError)
  })
})

/** 一个只认 getRank 与行情的假网站：pages 给每次请求的编号与总数。 */
function site(respond: (offset: number, attempt: number) => { codes: string[]; total: number }) {
  const offsets: number[] = []
  const fetch = (async (input: string | URL) => {
    const url = new URL(input.toString())
    if (url.host === 'qt') return new Response(`v_x="${'~'.repeat(30)}20261022150300~";`)
    const offset = Number(url.searchParams.get('offset'))
    offsets.push(offset)
    const { codes, total } = respond(offset, offsets.filter((other) => other === offset).length)
    const rank_list = codes.map((code) => ({ code, name: code, zdf: '1.00' }))
    return new Response(JSON.stringify({ code: 0, data: { rank_list, offset, total } }))
  }) as typeof globalThis.fetch
  const boards = createTencentBoards({
    endpoints: { tencentBoards: 'https://rank/get', tencentBoardMembers: '', tencentQuote: 'https://qt/q=' },
    now: () => EVENING,
    fetch,
    sleep: async () => {},
  })
  return { boards, offsets }
}
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, index) => `pt${from + index}`)

describe('翻页', () => {
  it('一次 200 条翻到总数为止，时刻取自行情', async () => {
    const { boards, offsets } = site((offset) => ({ codes: range(offset, Math.min(offset + 200, 450)), total: 450 }))
    const table = await boards.boards('concept')
    expect(offsets).toEqual([0, 200, 400])
    expect(table.rows).toHaveLength(450)
    expect(table).toMatchObject({ asOf: utc('2026-10-22T07:03:00'), availableAt: EVENING })
    expect(table.source).toEqual({ provider: 'tencent', fallback: false })
  })

  it('翻页时有板块换了页（重一个、漏一个）：再翻一遍补上，不重复也不缺', async () => {
    const { boards, offsets } = site((offset, attempt) => ({
      codes: offset === 0 || attempt > 1 ? range(offset, Math.min(offset + 200, 250)) : ['pt0', ...range(201, 250)],
      total: 250,
    }))
    const table = await boards.boards('concept')
    expect(offsets).toEqual([0, 200, 0, 200])
    expect(new Set(table.rows.map((row) => row.code)).size).toBe(250)
    expect(table.rows).toHaveLength(250)
    expect(table.source.incomplete).toBeUndefined()
  })

  it('两遍都串页：给有的，写明缺几个', async () => {
    const { boards } = site((offset) => ({
      codes: offset === 0 ? range(0, 200) : ['pt0', ...range(201, 250)],
      total: 250,
    }))
    expect((await boards.boards('concept')).source.incomplete).toBe('249 of 250 boards')
  })

  it('有一页没给全：再翻一遍；还缺就是失败，不拿前几页当全部', async () => {
    const { boards, offsets } = site((offset) => ({ codes: offset === 200 ? [] : range(offset, 200), total: 250 }))
    await expect(boards.boards('concept')).rejects.toThrow(/缺了一页.*250.*200/)
    expect(offsets).toEqual([0, 200, 0, 200])
    const healed = site((offset, attempt) => ({
      codes: offset === 200 && attempt === 1 ? [] : range(offset, Math.min(offset + 200, 250)),
      total: 250,
    }))
    expect((await healed.boards.boards('concept')).rows).toHaveLength(250)
  })

  it('几格同时要只取一次；失败的不留，下一次重取', async () => {
    const { boards, offsets } = site(() => ({ codes: ['pt1'], total: 1 }))
    await Promise.all([boards.boards('industry'), boards.boards('industry')])
    expect(offsets).toHaveLength(1)
  })
})

describe('板块里有哪些票', () => {
  const page = (list: object[], total: number, offset: number) =>
    new Response(JSON.stringify({ code: 0, data: { rank_list: list.slice(offset, offset + 200), offset, total } }))
  /** 人形机器人一个概念、白酒一个行业；members 是成分接口给的，total 是它自己说的总数。 */
  const service = (members: object[], total = members.length, streaks?: () => Promise<ReadonlyMap<string, number>>) => {
    const asked: URL[] = []
    const fetch = (async (input: string | URL) => {
      const url = new URL(input.toString())
      if (url.host === 'qt') return new Response(`v_x="${'~'.repeat(30)}20261022150300~";`)
      const offset = Number(url.searchParams.get('offset'))
      if (url.host === 'rank')
        return url.searchParams.get('board_type') === 'gn'
          ? page([{ code: 'pt02GN2238', name: '人形机器人' }], 1, offset)
          : page([{ code: 'pt01801125', name: '白酒Ⅱ' }], 1, offset)
      asked.push(url)
      return page(members, total, offset)
    }) as typeof globalThis.fetch
    const boards = createTencentBoards({
      endpoints: {
        tencentBoards: 'https://rank/get',
        tencentBoardMembers: 'https://members/get',
        tencentQuote: 'https://qt/q=',
      },
      now: () => EVENING,
      fetch,
      streaks,
      isMainlineIndustry: async (name: string) => name === '食品饮料-白酒',
      sleep: async () => {},
    })
    return { boards, asked }
  }
  const stocks = (count: number) =>
    Array.from({ length: count }, (_, index) => ({ code: `sh${600000 + index}`, name: `票${index}`, zdf: '1.00' }))

  it('涨跌幅换成小数、成交额万元换成元；B 股不收；缺的写空', () => {
    const items = parseRankPage({
      code: 0,
      data: {
        total: 3,
        rank_list: [
          { code: 'sz200012', name: '南玻B', zdf: '1.00', turnover: '100' },
          { code: 'sh688981', name: '中芯国际', zdf: '--', turnover: '' },
          { code: 'sh600519', name: '贵州茅台', zdf: '0.31', turnover: '316658' },
        ],
      },
    }).items
    expect(memberRows(items, true, new Map([['600519.XSHG', 2]]))).toEqual([
      { symbol: '600519.XSHG', name: '贵州茅台', change: 0.0031, boards: 2, amount: 3_166_580_000 },
      { symbol: '688981.XSHG', name: '中芯国际', change: null, boards: 0, amount: null },
    ])
  })

  it('按 cn.boards 的名字找编号，翻到总数为止；带上版本号（不带就缺科创板）', async () => {
    const { boards, asked } = service(stocks(450), 450, async () => new Map([['600001.XSHG', 3]]))
    const table = await boards.members('人形机器人', undefined)
    expect(asked.map((url) => url.searchParams.get('offset'))).toEqual(['0', '200', '400'])
    expect(asked[0].searchParams.get('board_code')).toBe('pt02GN2238')
    expect(asked[0].searchParams.get('_appver')).toBeTruthy()
    expect(table.rows).toHaveLength(450)
    expect(table.rows.find((row) => row.symbol === '600001.XSHG')).toMatchObject({ change: 0.01, boards: 3 })
    expect(table.source).toEqual({ provider: 'tencent', fallback: false })
    expect((await boards.members('白酒Ⅱ', undefined)).rows).toHaveLength(450)
    expect(asked.at(-1)!.searchParams.get('board_code')).toBe('pt01801125')
  })

  it('主线的两级行业名联动到二级行业，不把任意带横线的名字当行业', async () => {
    const { boards, asked } = service(stocks(1))
    await boards.members('食品饮料-白酒', undefined)
    expect(asked.at(-1)!.searchParams.get('board_code')).toBe('pt01801125')
    await expect(boards.members('其他-白酒', undefined)).rejects.toMatchObject({ code: 'invalid_request' })
  })

  it('名字末尾的级别记号不管（「白酒」就是「白酒Ⅱ」），跟题材条同一条规则', async () => {
    const { boards, asked } = service(stocks(1))
    expect((await boards.members('白酒', undefined)).rows).toHaveLength(1)
    expect(asked.at(-1)!.searchParams.get('board_code')).toBe('pt01801125')
  })

  it('缺一页就是失败，不拿前几页当全部', async () => {
    await expect(service(stocks(200), 450).boards.members('人形机器人', undefined)).rejects.toThrow(
      /缺了一页.*450.*200/,
    )
  })

  it('没有这个名字是参数不对（不是没取到）；没给板块是空表，不去问上游', async () => {
    const { boards, asked } = service(stocks(1))
    await expect(boards.members('昨日涨停', undefined)).rejects.toMatchObject({ code: 'invalid_request' })
    expect((await boards.members('', undefined)).rows).toEqual([])
    expect(asked).toHaveLength(0)
  })

  it('看往日：成分是现在的，那天的涨跌写空并写明；涨停池没取到，连板写空也写明', async () => {
    const { boards } = service(stocks(1), 1, async () => {
      throw new Error('坏了')
    })
    const table = await boards.members('人形机器人', '2026-10-21')
    expect(table.rows[0]).toMatchObject({ change: null, boards: null })
    expect(table.source.incomplete).toContain('no prices for 2026-10-21')
    expect(table.source.incomplete).toContain('no limit-up streaks')
    expect(table.asOf).toBe(utc('2026-10-21T07:00:00'))
  })
})

describe('连接器', () => {
  it('打在假上游上：按类型取，概念里不是题材的不收；来源写腾讯', async () => {
    const spec = ashareInfo().datasets!.find((item) => item.id === 'cn.boards')!
    expect(spec.origin).toMatchObject({ provider: 'tencent', official: false })
    fake = await startFakeAshare({ now: () => EVENING })
    const source = ashareAdapter({ endpoints: fake.endpoints, now: () => EVENING }).open(clock)
    const concept = await source.query!('cn.boards', { type: 'concept' }, signal)
    expect(concept.rows.map((row) => [row.rank, row.code, row.leaderSymbol])).toEqual([
      [1, 'pt02GN0002', '300750.XSHE'],
      [2, 'pt02GN0001', '600519.XSHG'],
      [3, 'pt02GN0003', null],
    ])
    expect(concept.asOf).toBe(utc('2026-10-22T07:03:00'))
    const industry = await source.query!('cn.boards', { type: 'industry' }, signal)
    expect(industry.rows.map((row) => row.code)).toEqual(['pt01800003', 'pt01800002', 'pt01800001'])
    await expect(source.query!('cn.boards', {}, signal)).rejects.toMatchObject({ code: 'invalid_request' })
  })

  it('成分打在假上游上：名字找到编号，来源写腾讯', async () => {
    fake = await startFakeAshare({ now: () => EVENING })
    const source = ashareAdapter({ endpoints: fake.endpoints, now: () => EVENING }).open(clock)
    const table = await source.query!('cn.themeMembers', { board: 'Fake board pt02GN0001' }, signal)
    expect(table.rows.map((row) => row.symbol)).toEqual(['600519.XSHG', '688981.XSHG'])
    expect(table.source.provider).toBe('tencent')
    await expect(source.query!('cn.themeMembers', { board: 'MSCI' }, signal)).rejects.toMatchObject({
      code: 'invalid_request',
    })
  })

  it('板块排行坏了照实说哪家、什么错，涨跌分布与涨停池不受影响', async () => {
    fake = await startFakeAshare({ now: () => EVENING })
    const source = ashareAdapter({ endpoints: fake.endpoints, now: () => EVENING }).open(clock)
    fake.fail('txboards', 502)
    await expect(source.query!('cn.boards', { type: 'concept' }, signal)).rejects.toMatchObject({
      message: expect.stringContaining('腾讯板块排行：上游回了 502'),
    })
    expect((await source.query!('cn.breadth', {}, signal)).rows).toHaveLength(1)
  })

  it('属性类的概念板块（昨日涨停、新股与次新股、高送转）从真实响应里剔掉，题材留下', async () => {
    const fetch = (async (input: string | URL) =>
      new URL(input.toString()).host === 'qt'
        ? new Response(`v_x="${'~'.repeat(30)}20261225150300~";`)
        : new Response(JSON.stringify(fixture.concept))) as typeof globalThis.fetch
    const boards = createTencentBoards({
      endpoints: { tencentBoards: 'https://rank/get', tencentBoardMembers: '', tencentQuote: 'https://qt/q=' },
      now: () => utc('2026-12-26T00:00:00'),
      fetch,
      sleep: async () => {},
    })
    expect((await boards.boards('concept')).rows.map((row) => row.name)).toEqual(['芯片概念'])
  })
})
