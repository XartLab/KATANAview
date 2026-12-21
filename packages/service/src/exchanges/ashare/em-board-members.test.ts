// SPDX-License-Identifier: AGPL-3.0-only
// 东方财富的板块成分（cn.boardMembers，#2692）：认哪个板块、行情与涨停池怎么合、什么都没有时写什么。上游用对象顶着，不连外网；
// 状态与龙头的口径由 packages/market 的金样例管。
import { describe, expect, it } from 'vite-plus/test'
import { createProvider, UpstreamError } from '../http.ts'
import { createBoardMembers } from './board-members.ts'
import type { MarketSnapshot } from './datasets.ts'
import { createEmBoardMembers, findEmBoard, withSectorKeys } from './em-board-members.ts'
import type { EmBoard, Membership } from './theme-membership.ts'

const at = (clock: string) => Date.parse(`2026-12-21T${clock}:00+08:00`)
const board = (code: string, name: string, kind: EmBoard['kind'], members: number[], level: number | null = null) => ({
  code,
  name,
  kind,
  level,
  members,
})
const membership: Membership = {
  fetchedAt: Date.parse('2026-12-22T03:00:00+08:00'),
  concept: [],
  industry: [],
  symbols: ['600001.XSHG', '600002.XSHG', '920003.BJSE', '600004.XSHG', '600005.XSHG'],
  boards: [
    board('BK0596', '融资融券', 'concept', [0, 1, 2, 3, 4]),
    board('BK1115', '跨境电商', 'concept', [0]),
    board('BK1547', '跨境电商', 'industry', [1], 3),
    board('BK1201', '电子', 'industry', [0, 1], 1),
    board('BK1036', '白酒Ⅱ', 'industry', [1], 2),
    board('BK0636', 'B股', 'concept', []),
  ],
}
const quote = (symbol: string, last: number, changePercent: number, volume: number) => ({
  symbol,
  name: `N${symbol.slice(0, 6)}`,
  last,
  changePercent,
  amount: volume * last,
  volume,
  turnoverRate: 1,
  volumeRatio: 2,
  marketCap: 2e9,
  floatMarketCap: 1e9,
})
const snapshot = (): MarketSnapshot => ({
  table: {
    dataset: 'cn.snapshot',
    asOf: at('10:30'),
    availableAt: at('10:31'),
    source: {
      provider: 'tencent',
      fallback: false,
    },
    rows: [
      quote('600001.XSHG', 11, 10, 100),
      quote('600002.XSHG', 10.5, 5, 100),
      quote('920003.BJSE', 13, 30, 100),
      quote('600004.XSHG', 9, 0, 0),
    ],
  },
  limitUp: new Map([
    ['600001.XSHG', 11],
    ['600002.XSHG', 11],
    ['920003.BJSE', 13],
    ['600004.XSHG', 9.9],
  ]),
})
const pool = async () => ({ asOf: at('10:30'), pool: new Map([['600001.XSHG', 3]]) })

function open(options: Partial<Parameters<typeof createEmBoardMembers>[0]> = {}, failure: string | null = null) {
  const asked: string[] = []
  const eastmoney = createEmBoardMembers({
    membership: { load: async () => membership, failure: () => failure },
    snapshot: async () => snapshot(),
    limitUp: pool,
    ...options,
  })
  const provider = createProvider({
    name: '新浪财经',
    gapMs: 0,
    sleep: async () => {},
    fetch: (async (url: string) => {
      asked.push(url)
      return Response.json([
        {
          symbol: 'sh600002',
          name: 'N',
          trade: '10',
          changepercent: 1,
          amount: 5,
          volume: 5,
        },
      ])
    }) as unknown as typeof fetch,
  })
  const members = createBoardMembers(provider, {
    eastmoney,
    boards: async () => [{ code: 'gn_dzsw', name: '电子商务', type: 'concept' }],
    limitUp: async () => (await pool()).pool,
  })
  return { members: members.members, asked }
}
const reasonOf = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: unknown) => {
      const { code, reason, message } = error as { code: string; reason?: { code: string }; message: string }
      return [reason?.code ?? code, message]
    },
  )

describe('认哪个板块', () => {
  it.each([
    ['BK1547', 'BK1547'],
    ['跨境电商', 'BK1115'],
    ['电子', 'BK1201'],
    ['白酒', 'BK1036'],
    ['食品饮料-白酒', 'BK1036'],
    ['新能源-没有这个', undefined],
  ])('%s → %s', (input, code) => {
    expect(findEmBoard(membership.boards, input)?.board.code).toBe(code)
  })

  it('给名字先东方财富后新浪，给新浪的代码只问新浪；两家都没有是请求不对', async () => {
    const { members, asked } = open()
    expect((await members('电子')).source.provider).toBe('eastmoney+tencent')
    expect(asked).toHaveLength(0)
    const sina = await members('电子商务')
    expect(sina).toMatchObject({
      source: { provider: 'sina' },
      rows: [{ boardCode: 'gn_dzsw', boardName: '电子商务' }],
    })
    expect((await members('gn_other')).rows[0]).toMatchObject({ boardCode: 'gn_other', membershipDate: null })
    expect(await reasonOf(members('没有这个'))).toEqual(['invalid_request', '东方财富与新浪都没有叫「没有这个」的板块'])
    expect((await members('')).rows).toEqual([])
  })
})

describe('归属配行情', () => {
  it('行情是快照那一刻的，几板看涨停池，池里没有的北交所看涨停价；停牌排最后，不在行情里的写出几只', async () => {
    const table = await open().members('BK0596')
    expect(table).toMatchObject({ dataset: 'cn.boardMembers', asOf: at('10:30'), availableAt: at('10:31') })
    expect(table.source).toEqual({
      provider: 'eastmoney+tencent',
      fallback: false,
      incomplete: '有 1 只成分不在今天的行情里，没有列出',
    })
    expect(
      table.rows.map((row) => [
        row.rank,
        row.symbol,
        row.changePercent,
        row.limitUp,
        row.streak,
        row.suspended,
        row.leader,
      ]),
    ).toEqual([
      [1, '920003.BJSE', 30, true, null, false, false],
      [2, '600001.XSHG', 10, true, 3, false, true],
      [3, '600002.XSHG', 5, false, 0, false, false],
      [4, '600004.XSHG', null, false, 0, true, false],
    ])
    expect(table.rows[0]).toMatchObject({
      boardCode: 'BK0596',
      boardName: '融资融券',
      boardKind: 'concept',
      membershipDate: '2026-12-22',
      last: 13,
      volumeRatio: 2,
      floatMarketCap: 1e9,
    })
  })

  it('同名的概念与行业：列概念，写明还有一个行业', async () => {
    expect((await open().members('跨境电商')).source.incomplete).toContain('同名的行业（BK1547）')
  })

  it.each([
    ['取不到', async () => Promise.reject(new UpstreamError('push2ex 断了')), '没取到（push2ex 断了）'],
    ['还是上一个交易日的', async () => ({ ...(await pool()), asOf: at('10:30') - 3 * 86_400_000 }), '还没出今天的'],
  ])('涨停池%s：涨停按涨停价判，连板数空着，写明原因', async (_, limitUp, why) => {
    const table = await open({ limitUp }).members('电子')
    expect(table.source.incomplete).toContain(why)
    expect(table.rows.map((row) => [row.symbol, row.limitUp, row.streak])).toEqual([
      ['600001.XSHG', true, null],
      ['600002.XSHG', false, 0],
    ])
  })
})

describe('没有成分时各写各的原因', () => {
  const none = { load: async () => null, failure: () => null }

  it('归属还没取到、取失败：不说成没有这个板块；新浪有同名的照样给新浪的', async () => {
    expect(await reasonOf(open({ membership: none }).members('融资融券'))).toEqual([
      'not_ready',
      expect.stringContaining('还没取到'),
    ])
    expect(await reasonOf(open({ membership: none }).members('BK0596'))).toEqual(['not_ready', expect.any(String)])
    expect(await reasonOf(open({ membership: { ...none, failure: () => '第 3 页超时' } }).members('融资融券'))).toEqual(
      ['not_ready', expect.stringContaining('第 3 页超时')],
    )
    expect((await open({ membership: none }).members('电子商务')).source.provider).toBe('sina')
  })

  it('成分全是 B 股、行情没取到', async () => {
    expect(await reasonOf(open().members('B股'))).toEqual(['source_unsupported', expect.stringContaining('都是 B 股')])
    const failed = open({ snapshot: async () => Promise.reject(new UpstreamError('腾讯行情断了')) })
    expect(await reasonOf(failed.members('电子'))).toEqual([undefined, '腾讯行情断了'])
  })
})

describe('联动写哪个板块（#2974 审）', () => {
  const boards = (rows: { code: string; name: string }[]) => ({
    dataset: 'cn.boards',
    asOf: 0,
    availableAt: 0,
    source: { provider: 'eastmoney', fallback: false as const },
    rows: rows.map((row) => ({ ...row, sectorKey: row.name })),
  })
  it('名字在东方财富里不止一个板块（概念与行业都叫跨境电商）：写代码，点的是哪个就列哪个；别的写名字', async () => {
    const table = withSectorKeys(
      boards([
        { code: 'BK1547', name: '跨境电商' },
        { code: 'BK1201', name: '电子' },
      ]),
      membership,
    )
    expect(table.rows.map((row) => row.sectorKey)).toEqual(['BK1547', '电子'])
    expect((await open().members(String(table.rows[0]!.sectorKey))).rows[0]).toMatchObject({ boardCode: 'BK1547' })
    // 归属还没取到：认不出同名，照旧写名字。
    expect(withSectorKeys(boards([{ code: 'BK1547', name: '跨境电商' }]), null).rows[0]!.sectorKey).toBe('跨境电商')
  })
})

describe('新浪板块的停牌（#2974 审）', () => {
  /** 整个板块都停牌：每只的成交量都是 0。 */
  const allHalted = (clock: string) => {
    const provider = createProvider({
      name: '新浪财经',
      gapMs: 0,
      sleep: async () => {},
      fetch: (async () =>
        Response.json([
          {
            symbol: 'sh600002',
            name: 'A',
            trade: '10',
            changepercent: 0,
            amount: 0,
            volume: 0,
          },
          {
            symbol: 'sh600003',
            name: 'B',
            trade: '8',
            changepercent: 0,
            amount: 0,
            volume: 0,
          },
        ])) as unknown as typeof fetch,
    })
    return createBoardMembers(provider, { now: () => at(clock) }).members('gn_halt')
  }
  it('盘中整个板块都停牌：照样标停牌，不当成还没开盘', async () => {
    expect((await allHalted('10:30')).rows.map((row) => row.suspended)).toEqual([true, true])
  })
  it('交易日 09:30 之前谁都没成交：不标停牌', async () => {
    expect((await allHalted('09:20')).rows.map((row) => row.suspended)).toEqual([false, false])
  })
})
