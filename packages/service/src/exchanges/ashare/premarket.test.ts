// SPDX-License-Identifier: AGPL-3.0-only
// 盘前与场外数据（#2166）：隔夜外盘、全球指数、国内期货主连、期指持仓、公告、集合竞价。打在本机的假上游上（dev/fake-ashare.ts），不连外网。
// 假上游的形状照 2026-11-20 从本机读到的真实响应写；真实上游的内容没有在这里验证（见各连接器文件头）。
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatasetTable } from '@katanaview/market/wire/dataset'
import type { ServedSource } from '@katanaview/market/wire/source'
import type { ServiceClock } from '@katanaview/market/wire/clock'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { fakeFutureBase, startFakeAshare, type FakeAshare } from '../../dev/fake-ashare.ts'
import { createArchive } from './archive.ts'
import { checkAuctionSnapshot, createAuction, matrixLimits } from './auction.ts'
import { createAuctionQueue, queueSnapshot } from './auction-queue.ts'
import { parseRef, toInstrument } from './symbols.ts'
import { rulesFor } from '@katanaview/market/rules'
import { liveReturns } from '@katanaview/market/cn-auction'
import { startDailyArchive } from './daily.ts'
import { easternOffset, parseFuturesKline, parseSinaFields, sinaDomesticFuture } from './global-quotes.ts'
import { parseAnnouncements } from './cninfo.ts'
import { parseCffex } from './cffex.ts'
import { ashareAdapter } from './index.ts'
import type { TencentQuote } from './tencent.ts'

let fake: FakeAshare | undefined
let folder: string | undefined
afterEach(async () => {
  await fake?.close()
  fake = undefined
  if (folder) await rm(folder, { recursive: true, force: true })
  folder = undefined
})

const utc = (text: string) => Date.parse(`${text}Z`)
const beijing = (text: string) => Date.parse(`${text}+08:00`)
/** 2026-10-22（周四）北京时间 20:00。 */
const EVENING = beijing('2026-10-22T20:00:00')
const signal = new AbortController().signal
const clock: ServiceClock = { now: () => EVENING, every: () => () => {} }

async function connect(at = EVENING, dataDir?: string): Promise<ServedSource> {
  fake = await startFakeAshare({ now: () => at })
  return ashareAdapter({ endpoints: fake.endpoints, now: () => at, dataDir }).open(clock)
}

describe('隔夜外盘 cn.overseas', () => {
  it(
    '项目与次序固定；报价时刻逐项写：美股是美东、港股是香港、新浪的是北京时间；涨跌幅来自上游',
    { timeout: 90_000 },
    async () => {
      const source = await connect()
      const table = await source.query!('cn.overseas', {}, signal)
      expect(table.rows.map((row) => row.key)).toEqual([
        'DJI',
        'IXIC',
        'INX',
        'NQ',
        'HSI',
        'HSTECH',
        'NKY',
        'KOSPI',
        'VIX',
        'CL',
        'GC',
      ])
      const by = Object.fromEntries(table.rows.map((row) => [row.key, row]))
      // 2026-11-19 16:59:13 美东（11 月是标准时间 UTC−5）。
      expect(by.DJI).toMatchObject({
        name: 'Fake Dow Jones',
        group: 'us',
        last: 46247.29,
        quoteTime: utc('2026-11-19T21:59:13'),
      })
      expect(by.DJI.changePercent).toBeCloseTo(0.65, 1)
      expect(by.HSTECH.quoteTime).toBe(beijing('2026-11-19T16:08:30'))
      // 新浪的时刻是北京时间，日期是假上游「今天」。
      expect(by.NKY.quoteTime).toBe(beijing('2026-10-22T08:59:25'))
      // hf_：涨跌 = 现价 − 昨结算，涨跌幅 = 现价 / 昨结算 − 1。
      expect(by.NQ).toMatchObject({ last: 100.5, group: 'futures' })
      expect(by.NQ.change).toBeCloseTo(0.5, 6)
      expect(by.NQ.changePercent).toBeCloseTo(0.5, 6)
      expect(table).toMatchObject({ dataset: 'cn.overseas', source: { provider: 'sina' } })
      expect(table.asOf).toBeLessThanOrEqual(table.availableAt)
    },
  )

  it('一家上游取不到：那一家的项目占行、各列是空，另一家的照常；两家都不行整张失败并写原因', async () => {
    const source = await connect()
    fake!.fail('sinaq', 502)
    const table = await source.query!('cn.overseas', {}, signal)
    const by = Object.fromEntries(table.rows.map((row) => [row.key, row]))
    expect(table.rows).toHaveLength(11)
    expect(by.NKY).toMatchObject({ last: null, changePercent: null, quoteTime: null })
    expect(by.DJI.last).toBe(46247.29)
    fake!.fail('qt', 502)
    // 表缓存 60 秒：换一个时钟的数据源绕开。
    const later = await connect(EVENING + 120_000)
    fake!.fail('sinaq', 502)
    fake!.fail('qt', 502)
    await expect(later.query!('cn.overseas', {}, signal)).rejects.toMatchObject({
      code: 'source_error',
      message: expect.stringContaining('502'),
    })
  })
})

describe('全球指数 cn.globalIndices', () => {
  it('上游不认识的指数照样占一行（名字用我们的、数是空）；没有日期时间的指数报价时刻是空，不拿取数时刻顶', async () => {
    const source = await connect()
    const table = await source.query!('cn.globalIndices', {}, signal)
    const by = Object.fromEntries(table.rows.map((row) => [row.key, row]))
    expect(table.rows.map((row) => row.region)).toEqual(
      table.rows
        .map((row) => row.region)
        .sort(
          (a, b) =>
            ['china', 'asia', 'americas', 'emea'].indexOf(String(a)) -
            ['china', 'asia', 'americas', 'emea'].indexOf(String(b)),
        ),
    )
    expect(by.HSCEI).toMatchObject({
      name: 'Hang Seng China Enterprises',
      last: null,
      changePercent: null,
      quoteTime: null,
    })
    expect(by.SMI).toMatchObject({ last: 11929.8, changePercent: 0.45, quoteTime: null })
    // A 股指数走原有的 A 股快照：假上游的行情时刻是「今天 15:00:03」（北京时间）。
    expect(by['000001'].quoteTime).toBe(beijing('2026-10-22T15:00:03'))
    expect(by.DAX).toMatchObject({ region: 'emea', last: 1000.5 })
  })
})

describe('国内期货主连 cn.futures', () => {
  it(
    '今日涨幅对昨结算；3 日、7 日对前 3 个、前 7 个已收盘交易日的收盘价（今天那根不算）',
    { timeout: 120_000 },
    async () => {
      const source = await connect()
      const table = await source.query!('cn.futures', {}, signal)
      expect(table.rows).toHaveLength(42)
      const rb = table.rows.find((row) => row.key === 'RB0')!
      const base = fakeFutureBase('RB0')
      const last = base + 5
      expect(rb).toMatchObject({ name: 'Fake RB0', exchange: 'SH', last, openInterest: 1596313, volume: 719778 })
      expect(rb.changePercent).toBeCloseTo((last / base - 1) * 100, 6)
      // 假日线：到今天为止最近 12 个交易日，第 k 根（从 0 起）收 base − 12 + k；今天是第 11 根，已收盘的 11 根里倒数第 3、第 7 根是第 8、第 4 根。
      expect(rb.change3d).toBeCloseTo((last / (base - 12 + 8) - 1) * 100, 6)
      expect(rb.change7d).toBeCloseTo((last / (base - 12 + 4) - 1) * 100, 6)
      expect(rb.quoteTime).toBe(beijing('2026-10-22T08:59:00'))
    },
  )

  it('新浪整个取不到：整张失败并写原因（不回半张）', { timeout: 120_000 }, async () => {
    const source = await connect()
    fake!.fail('sinaq', 502)
    await expect(source.query!('cn.futures', {}, signal)).rejects.toMatchObject({ code: 'source_error' })
  })
})

describe('期指持仓 cn.futuresOI', () => {
  it('收盘后默认是今天：两个合约各三个名次，增减带正负；要的日子还没到、不是交易日回原因', async () => {
    const source = await connect()
    const table = await source.query!('cn.futuresOI', {}, signal)
    expect(table.rows).toHaveLength(6)
    expect(table.rows[0]).toEqual({
      contract: 'IF2611',
      rank: 1,
      volumeMember: 'Fake member 1',
      volume: 3000,
      volumeChange: -50,
      longMember: 'Fake member 1',
      long: 2700,
      longChange: 30,
      shortMember: 'Fake member 2',
      short: 2400,
      shortChange: -20,
    })
    expect(table.asOf).toBe(beijing('2026-10-22T15:00:00'))
    const ic = await source.query!('cn.futuresOI', { product: 'IC', date: '2026-10-21' }, signal)
    expect(ic.rows[0].contract).toBe('IC2611')
    expect(ic.asOf).toBe(beijing('2026-10-21T15:00:00'))
    await expect(source.query!('cn.futuresOI', { date: '2026-10-23' }, signal)).rejects.toMatchObject({
      reason: { code: 'not_ready' },
    })
    await expect(source.query!('cn.futuresOI', { date: '2026-10-18' }, signal)).rejects.toMatchObject({
      reason: { code: 'non_trading_day' },
    })
  })

  it('15:30 之前不写日子取上一个交易日的；写了今天又没出就回「还没出」，不拿昨天顶', async () => {
    const source = await connect(beijing('2026-10-22T15:10:00'))
    const table = await source.query!('cn.futuresOI', {}, signal)
    expect(table.asOf).toBe(beijing('2026-10-21T15:00:00'))
    // 假上游当天 15:30 之前没有文件（回 HTML 页）。
    await expect(source.query!('cn.futuresOI', { date: '2026-10-22' }, signal)).rejects.toMatchObject({
      reason: { code: 'not_ready' },
      message: expect.stringContaining('还没有 2026-10-22'),
    })
  })

  it('解析：认出的日子不是请求的那天是格式变了；没有数据行是 null（这一天没有文件）', () => {
    const line = (day: string) => `${day},IF2611,1,A,10,1,B,20,2,C,30,3`
    expect(parseCffex('trade day\r\n,,,\r\n<html>', '2026-10-22')).toBeNull()
    expect(parseCffex(line('20261022'), '2026-10-22')).toHaveLength(1)
    expect(() => parseCffex(line('20261021'), '2026-10-22')).toThrow('不拿别的日子冒充')
    expect(() => parseCffex('20261022,IF2611,1,A,x,1,B,20,2,C,30,3', '2026-10-22')).toThrow('格式不对')
  })
})

describe('公告 cn.announcements', () => {
  it('不写日子：最近一次收盘以来的，新的在前；增减持只留股权变动类里标题带增持或减持的', async () => {
    const source = await connect()
    const all = await source.query!('cn.announcements', {}, signal)
    // 每 20 分钟一条，20:00 往前到 15:00 收盘共 15 条（15:00 那条含）。
    expect(all.rows).toHaveLength(15)
    expect(all.rows[0]).toMatchObject({ time: EVENING - 20 * 60_000, symbol: '300750.XSHE', name: 'Fake CATL' })
    expect(all.rows[0].url).toBe('http://static.cninfo.com.cn/finalpage/2026-11-19/1225680000.PDF')
    const times = all.rows.map((row) => row.time as number)
    expect(times).toEqual([...times].sort((a, b) => b - a))
    expect(all.asOf).toBe(EVENING - 20 * 60_000)
    // 按标题归的类别（假上游第 0 条带「增持」、第 2 条带「减持」，单数条什么都没带）；表头写这次覆盖的段，取全了（#2745）。
    expect(all.rows.slice(0, 3).map((row) => row.type)).toEqual(['increase', 'other', 'decrease'])
    const from = beijing('2026-10-22T15:00:00')
    expect(all).toMatchObject({ coverage: { from, to: EVENING, reached: from, complete: true, scanned: 15 } })
    const reminders = await source.query!('cn.announcements', { kind: 'reminders' }, signal)
    expect(reminders.rows).toHaveLength(8)
    const holdings = await source.query!('cn.announcements', { kind: 'holdings' }, signal)
    expect(holdings.rows).toHaveLength(6)
    for (const row of holdings.rows) expect(String(row.title)).toMatch(/增持|减持/)
  })

  it('写了日子：那一天披露的全部（翻页取到 40 条）；日子还没到回 not_ready', async () => {
    const source = await connect()
    const day = await source.query!('cn.announcements', { date: '2026-10-22' }, signal)
    expect(day.rows).toHaveLength(40)
    await expect(source.query!('cn.announcements', { date: '2026-10-23' }, signal)).rejects.toMatchObject({
      reason: { code: 'not_ready' },
    })
  })

  it('解析：条目缺字段是格式变了；announcements 是 null 是空页', () => {
    expect(parseAnnouncements({ announcements: null, hasMore: false, totalAnnouncement: 0 })).toEqual({
      rows: [],
      hasMore: false,
      total: 0,
    })
    expect(() => parseAnnouncements({ announcements: [{ secCode: '1' }] })).toThrow('格式不对')
    expect(() => parseAnnouncements({ announcements: {} })).toThrow('格式不对')
  })
})

describe('竞价涨停挂单 cn.auctionQueue', () => {
  const day = '2026-10-22'
  const quote = (last: number, over: Partial<TencentQuote> = {}): TencentQuote => ({
    last,
    prevClose: 10,
    changePercent: 10,
    quoteVolume: 0,
    limitUp: 11,
    limitDown: 9,
    high: null,
    open: null,
    low: null,
    stamp: '20261022091503',
    auction: { volume: 0, bid1: 1000, bid1Price: 11, bid2: 500, ask1: 1000, ask1Price: 11, ask2: 0 },
    name: 'x',
    volume: 0,
    turnoverRate: null,
    volumeRatio: null,
    marketCap: null,
    floatMarketCap: 1e9,
    ...over,
  })
  const frame = (minute: string, quotes: Record<string, TencentQuote | undefined>) =>
    queueSnapshot(
      Object.entries(quotes).map(([symbol, item]) => ({ symbol, name: symbol, quote: item })),
      {
        asOf: beijing(`${day}T09:${minute}:03`),
        availableAt: beijing(`${day}T09:${minute}:05`),
        source: { provider: 'tencent', fallback: false },
      },
    )

  it('只留挂在涨停价上的，量换成元；没取到行情的不算', () => {
    const { rows } = frame('15', { A: quote(11), B: quote(10.99), C: undefined })
    expect(rows).toEqual([
      { symbol: 'A', name: 'A', floatMarketCap: 1e9, changePercent: 10, matched: 11_000, rest: 5500 },
    ])
  })

  it('行情还停在上一个交易日收盘的不算挂着：那时涨停收盘，价也等于涨停价', () => {
    const { rows } = frame('16', { A: quote(11, { stamp: '20261021150003' }), B: quote(11) })
    expect(rows.map((row) => row.symbol)).toEqual(['B'])
  })

  it('服务到点真的把挂单存下来，能从 cn.auctionQueue 读回', { timeout: 90_000 }, async () => {
    const at = beijing(`${day}T09:25:10`)
    const dataDir = await mkdtemp(join(tmpdir(), 'katana-auction-queue-'))
    try {
      fake = await startFakeAshare({ now: () => at })
      const schedule: ServiceClock = { now: () => at, every: () => () => {} }
      const source = ashareAdapter({ endpoints: fake.endpoints, now: () => at, dataDir, schedule }).open(schedule)
      await expect
        .poll(
          () =>
            source.query!('cn.auctionQueue', {}, signal).then(
              ({ dataset }) => dataset,
              () => 'none',
            ),
          {
            timeout: 20_000,
          },
        )
        .toBe('cn.auctionQueue')
    } finally {
      await rm(dataDir, { recursive: true, force: true })
    }
  })

  it('竞价进行中就给今天已存的几份；没到 09:15、没存过、不是交易日各有原因', async () => {
    const archive = createArchive({})
    const at = (clockText: string) => createAuctionQueue({ archive, now: () => beijing(`${day}T${clockText}`) })
    await expect(at('09:16:00').query(undefined)).rejects.toMatchObject({ reason: { code: 'source_unsupported' } })
    await archive.write(day, 'cn.auctionQueue.0915', frame('15', { A: quote(11), B: quote(11) }))
    await archive.write(day, 'cn.auctionQueue.0917', frame('17', { B: quote(11), D: quote(11) }))
    const table = await at('09:18:00').query(undefined)
    expect(table.asOf).toBe(beijing(`${day}T09:17:03`))
    expect(table.rows.map((row) => [row.symbol, row.held, JSON.parse(String(row.trail)).length])).toEqual([
      ['B', 1, 2],
      ['D', 1, 1],
      ['A', 0, 1],
    ])
    await expect(at('09:14:00').query(day)).rejects.toMatchObject({ reason: { code: 'not_ready' } })
    await expect(at('09:18:00').query('2026-10-18')).rejects.toMatchObject({ reason: { code: 'non_trading_day' } })
  })
})

describe('集合竞价 cn.auction', () => {
  const day = '2026-10-22'
  const snapshot = (minute: string, amount: number, asOf = beijing(`${day}T09:${minute}:30`)): DatasetTable => ({
    dataset: 'cn.snapshot',
    asOf,
    availableAt: asOf + 5000,
    source: { provider: 'tencent', fallback: false },
    rows: [
      {
        symbol: '600519.XSHG',
        name: 'Fake Moutai',
        board: 'main',
        last: 1500,
        changePercent: 2.5,
        amount,
        volume: 100,
      },
      {
        symbol: '300750.XSHE',
        name: 'Fake CATL',
        board: 'chinext',
        last: 200,
        changePercent: -1,
        amount: 5e7,
        volume: 10,
      },
    ],
  })

  it('每分钟存一份：09:15–09:25 之间存、之外不存；已存的不重复取；那份快照不让位给前台', async () => {
    const archive = createArchive({})
    let at = beijing(`${day}T09:14:30`)
    const ticks: (() => void)[] = []
    const fakeClock: ServiceClock = { now: () => at, every: (_ms, tick) => (ticks.push(tick), () => {}) }
    let taken = 0
    startDailyArchive({
      clock: fakeClock,
      archive,
      jobs: [],
      auctionSnapshot: async () => snapshot('16', 1e8 + ++taken),
    })
    const settle = () => new Promise((resolve) => setTimeout(resolve, 20))
    await settle()
    expect(taken).toBe(0)
    for (const [clockText, key] of [
      ['09:15:10', '0915'],
      ['09:20:10', '0920'],
      ['09:25:10', '0925'],
      ['09:26:10', null],
    ] as const) {
      at = beijing(`${day}T${clockText}`)
      ticks.forEach((tick) => tick())
      await settle()
      if (key) expect(await archive.read(day, `cn.auction.${key}`), key).not.toBeNull()
    }
    expect(taken).toBe(3)
    // 同一分钟再来一轮不重复取。
    at = beijing(`${day}T09:25:40`)
    ticks.forEach((tick) => tick())
    await settle()
    expect(taken).toBe(3)
    expect(await archive.read(day, 'cn.auction.0926')).toBeNull()
  })

  it('刚启动在补往日的存档、卡着没完：竞价那几分钟照样存', async () => {
    const archive = createArchive({})
    let at = beijing(`${day}T09:14:30`)
    const ticks: (() => void)[] = []
    let asked = 0
    startDailyArchive({
      clock: { now: () => at, every: (_ms, tick) => (ticks.push(tick), () => {}) },
      archive,
      jobs: [
        {
          key: 'cn.limitUp',
          load: () => {
            asked += 1
            return new Promise<never>(() => {})
          },
        },
      ],
      auctionSnapshot: async () => snapshot('16', 1e8),
    })
    const settle = () => new Promise((resolve) => setTimeout(resolve, 20))
    await settle()
    at = beijing(`${day}T09:15:10`)
    ticks.forEach((tick) => tick())
    await settle()
    expect(asked).toBe(1)
    expect(await archive.read(day, 'cn.auction.0915')).not.toBeNull()
  })

  it('核对行情时刻：早于当天 09:15 的（上游还给着昨天的收盘数）不存', () => {
    expect(() => checkAuctionSnapshot(day, snapshot('16', 1, beijing('2026-10-21T15:00:03')))).toThrow('不存')
    expect(() => checkAuctionSnapshot(day, snapshot('16', 1))).not.toThrow()
  })

  it('没存到 09:25 那份：竞价对照写明结果缺，不拿撮合前的指示价当结果（#3182）', async () => {
    const archive = createArchive({})
    await archive.write(day, 'cn.auction.0924', snapshot('24', 0))
    const auction = createAuction({ archive, now: () => beijing(`${day}T10:00:00`) })
    await expect(auction.recap(day)).rejects.toMatchObject({
      reason: { code: 'source_unsupported' },
      message: expect.stringContaining('没有存到 2026-10-22 09:25 的竞价结果'),
    })
  })

  it('09:25 那份全市场成交额是 0：竞价对照按没出结果报，不当终稿', async () => {
    const archive = createArchive({})
    const zero = snapshot('25', 0)
    await archive.write(day, 'cn.auction.0925', { ...zero, rows: zero.rows.map((row) => ({ ...row, amount: 0 })) })
    let at = beijing(`${day}T09:26:00`)
    const auction = createAuction({ archive, now: () => at })
    await expect(auction.recap(day)).rejects.toMatchObject({ reason: { code: 'not_ready' } })
    at = beijing(`${day}T10:00:00`)
    await expect(auction.recap(day)).rejects.toMatchObject({ reason: { code: 'source_unsupported' } })
  })

  it('09:25 这份取数出错：下一分钟再取，不等 30 分钟', async () => {
    const archive = createArchive({})
    let at = beijing(`${day}T09:25:05`)
    const ticks: (() => void)[] = []
    const fakeClock: ServiceClock = { now: () => at, every: (_ms, tick) => (ticks.push(tick), () => {}) }
    let fail = true
    startDailyArchive({
      clock: fakeClock,
      archive,
      jobs: [],
      auctionSnapshot: async () => {
        if (fail) throw new Error('上游超时')
        return snapshot('25', 2e8)
      },
    })
    const settle = () => new Promise((resolve) => setTimeout(resolve, 20))
    await settle()
    fail = false
    at = beijing(`${day}T09:26:05`)
    ticks.forEach((tick) => tick())
    await settle()
    expect(await archive.read(day, 'cn.auction.0925')).not.toBeNull()
  })

  it('09:25 第一份成交额还是 0：接着取到 09:30 之前，取到真数就换掉', async () => {
    const archive = createArchive({})
    let at = beijing(`${day}T09:25:05`)
    const ticks: (() => void)[] = []
    const fakeClock: ServiceClock = { now: () => at, every: (_ms, tick) => (ticks.push(tick), () => {}) }
    const zero = () => {
      const table = snapshot('25', 0)
      return { ...table, rows: table.rows.map((row) => ({ ...row, amount: 0 })) }
    }
    const amounts: number[] = []
    let real = false
    startDailyArchive({
      clock: fakeClock,
      archive,
      jobs: [],
      auctionSnapshot: async (_date, minute) => {
        amounts.push(minute)
        return real ? snapshot('25', 2e8) : zero()
      },
    })
    const settle = () => new Promise((resolve) => setTimeout(resolve, 20))
    const tickAt = async (clockText: string) => {
      at = beijing(`${day}T${clockText}`)
      ticks.forEach((tick) => tick())
      await settle()
    }
    await settle()
    await tickAt('09:26:05')
    expect(amounts).toHaveLength(2)
    real = true
    await tickAt('09:27:05')
    expect((await archive.read(day, 'cn.auction.0925'))!.rows[0]!.amount).toBe(2e8)
    // 有真数了就不再取；09:30 起也不取。
    await tickAt('09:28:05')
    await tickAt('09:30:05')
    expect(amounts).toHaveLength(3)
  })

  it('最后一份是竞价结果；按 09:20 后增加的匹配股数计价；没存过的日子写原因，不补', async () => {
    const archive = createArchive({})
    const now = beijing(`${day}T10:00:00`)
    const auction = createAuction({ archive, now: () => now })
    await expect(auction.query(undefined)).rejects.toMatchObject({
      reason: { code: 'source_unsupported' },
      message: expect.stringContaining('没有存 2026-10-22 的竞价快照'),
    })
    const base = snapshot('20', 0)
    const final = snapshot('25', 150000)
    base.rows[0]!.matched = 60
    final.rows[0]!.matched = 100
    base.rows[1]!.matched = 10
    final.rows[1]!.matched = 10
    await archive.write(day, 'cn.auction.0920', base)
    await archive.write(day, 'cn.auction.0925', final)
    const table = await auction.query(undefined)
    expect(table.asOf).toBe(beijing(`${day}T09:25:30`))
    expect(table.rows).toHaveLength(2)
    expect(table.rows[0]).toEqual({
      symbol: '600519.XSHG',
      name: 'Fake Moutai',
      board: 'main',
      price: 1500,
      changePercent: 2.5,
      amount: 150000,
      volume: 100,
      lateAmount: 60000,
      // 没接上题材、昨日涨停池、规则与日线：这几列是 null，不写 0、不写 none。
      themes: null,
      prevStreak: null,
      limit: null,
      trail: JSON.stringify([null, null, null, null, null, 2.5, null, null, null, null, 2.5]),
      trailAmount: JSON.stringify([null, null, null, null, null, null, null, null, null, null, 150000]),
      fromOpen: null,
      dayChange: null,
      nextChange: null,
      dayNote: null,
      nextNote: null,
    })
    // 另一只两份里匹配股数一样：没有新增（0），不是 null。
    expect(table.rows[1].lateAmount).toBe(0)
    // 只有 09:20 之前的快照：没有「之后」可比，lateAmount 是 null。
    const early = createArchive({})
    await early.write(day, 'cn.auction.0918', snapshot('18', 1e7))
    const only = await createAuction({ archive: early, now: () => now }).query(undefined)
    expect(only.rows[0].lateAmount).toBeNull()
    // 09:15 之前的今天回原因；非交易日回退到不晚于它的最近交易日（2026-10-18 是周日 → 10-16 周五，没存过 → 写那天的原因）。
    await expect(createAuction({ archive, now: () => beijing(`${day}T09:10:00`) }).query(day)).rejects.toMatchObject({
      reason: { code: 'not_ready' },
      message: expect.stringContaining('还没到 2026-10-22 的集合竞价'),
    })
    await expect(auction.query('2026-10-18')).rejects.toMatchObject({
      message: expect.stringContaining('没有存 2026-10-16 的竞价快照'),
    })
  })

  it('竞价进行中取今天：给已存的几份（asOf 早于 09:25、没有「09:20 后新增」）；一份都还没存时说刚开始', async () => {
    const archive = createArchive({})
    const live = createAuction({ archive, now: () => beijing(`${day}T09:19:40`) })
    await expect(live.query(undefined)).rejects.toMatchObject({
      reason: { code: 'not_ready' },
      message: expect.stringContaining('刚开始'),
    })
    await archive.write(day, 'cn.auction.0916', snapshot('16', 1e7))
    await archive.write(day, 'cn.auction.0918', snapshot('18', 2e7))
    const table = await live.query(undefined)
    expect(table.asOf).toBe(beijing(`${day}T09:18:30`))
    expect(table.rows[0]).toMatchObject({ amount: 2e7, lateAmount: null })
  })

  it('叠题材、昨日连板、竞价涨停与收益；哪一样取不到只空那几列，不拖累整张表；竞价对照由同一张表算', async () => {
    const archive = createArchive({})
    await archive.write(day, 'cn.auction.0925', snapshot('25', 8e7))
    const now = beijing(`${day}T16:00:00`)
    const asked: string[] = []
    const auction = createAuction({
      archive,
      now: () => now,
      prevStreaks: async (date) => (
        asked.push(date),
        { value: new Map([['600519.XSHG', 2]]), availableAt: beijing(`${day}T09:26:00`) }
      ),
      themes: async () => {
        throw new Error('同花顺取不到')
      },
      limits: async () => ({ value: () => ({ percent: 10, tick: 0.01 }), availableAt: beijing(`${day}T09:00:00`) }),
      returns: async () => ({
        value: (symbol) =>
          symbol === '600519.XSHG'
            ? { fromOpen: 1.5, dayChange: 4, nextChange: -2, dayNote: null, nextNote: null }
            : { fromOpen: null, dayChange: null, nextChange: null, dayNote: 'suspended', nextNote: 'pending' },
        availableAt: beijing('2026-10-23T15:30:00'),
      }),
    })
    const table = await auction.query(day)
    expect(asked).toEqual([day])
    expect(table.rows[0]).toMatchObject({ prevStreak: 2, themes: null, limit: 'none', fromOpen: 1.5, nextChange: -2 })
    expect(table.rows[1]).toMatchObject({ prevStreak: 0, themes: null, dayChange: null, dayNote: 'suspended' })
    // 整表拿得到的时刻是并进来的各样里最晚的（次日收盘之后），不是 09:25 那份快照的。
    expect(table.availableAt).toBe(beijing('2026-10-23T15:30:00'))
    // 竞价对照：600519 涨 2.5% 不到 3%，风向标是空的；参照组两只里能算命中的一只、收红。
    const recap = await auction.recap(day)
    expect(recap).toMatchObject({ dataset: 'cn.auctionRecap', asOf: table.asOf, availableAt: table.availableAt })
    expect(recap.rows).toEqual([
      expect.objectContaining({ group: 'vane', count: 0, hitRate: null, members: '[]' }),
      expect.objectContaining({ group: 'all', count: 2, buyable: 1, hits: 1, hitRate: 100, best: '600519.XSHG' }),
    ])
  })

  it('盘中没存到 09:25 的最终快照：开盘价不知道，开盘到收盘留空写 noOpen，不拿更早的指示价顶（#2976 评审）', async () => {
    const archive = createArchive({})
    // 只存到 09:18 的指示价（1500）；实际开盘与现价都是 1575，拿指示价当开盘会算出 +5%。
    await archive.write(day, 'cn.auction.0918', snapshot('18', 1e7))
    const seen: (number | null)[] = []
    const table = await createAuction({
      archive,
      now: () => beijing(`${day}T10:00:00`),
      returns: async () => ({
        value: (_symbol, openPrice) => (seen.push(openPrice), liveReturns(1575, 5, openPrice)),
        availableAt: beijing(`${day}T10:00:00`),
      }),
    }).query(day)
    expect(seen.every((price) => price === null)).toBe(true)
    expect(table.rows[0]).toMatchObject({ fromOpen: null, dayChange: 5, dayNote: 'noOpen' })
    // 存到了 09:25：开盘价就是那份的竞价价，开盘到收盘照算。
    await archive.write(day, 'cn.auction.0925', snapshot('25', 8e7))
    const full = await createAuction({
      archive,
      now: () => beijing(`${day}T10:00:00`),
      returns: async () => ({
        value: (_symbol, openPrice) => liveReturns(1575, 5, openPrice),
        availableAt: beijing(`${day}T10:00:00`),
      }),
    }).query(day)
    expect(full.rows[0]).toMatchObject({ fromOpen: 5, dayNote: null })
  })

  it('没并进任何一样时，拿得到的时刻还是那份快照的', async () => {
    const archive = createArchive({})
    await archive.write(day, 'cn.auction.0925', snapshot('25', 8e7))
    const table = await createAuction({ archive, now: () => beijing(`${day}T16:00:00`) }).query(day)
    expect(table.availableAt).toBe(beijing(`${day}T09:25:30`) + 5000)
  })

  it('涨跌停口径由日线存档定：新股头几天、存档里没有的、存档太短确认不了的给 null；那天的昨收照给', () => {
    const calendar = ['2026-10-16', '2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22']
    const series = (ref: string, closes: number[]) => ({
      ref,
      close: Float64Array.from(closes),
      prev: Float64Array.from(closes.map((close) => close * 0.9)),
    })
    const matrix = {
      calendar,
      stored: calendar.map(() => true),
      series: [
        series('600519.XSHG', [10, 10, 10, 10, 10]),
        // 10-21 才上市：10-22 是上市第二天，主板头 5 天不设涨跌幅。
        series('605999.XSHG', [Number.NaN, Number.NaN, Number.NaN, 10, 20]),
      ],
    }
    const instrumentOf = (ref: string, name: string) => {
      const parsed = parseRef(ref)
      return parsed ? toInstrument(parsed, name) : null
    }
    const rulesOf = (instrument: Parameters<typeof rulesFor>[0], date: string) =>
      rulesFor(instrument, beijing(`${date}T15:00:00`))
    const limits = matrixLimits(matrix, day, instrumentOf, rulesOf)
    expect(limits('605999.XSHG', 'New listing')).toBeNull()
    expect(limits('000001.XSHE', 'Not archived')).toBeNull()
    // 存档只有 5 天、600519 头一天就在：确认不了它是不是 5 天内上市的新股，判不了。
    expect(limits('600519.XSHG', 'Fake Moutai')).toBeNull()
    // 存档更长时是老股：给幅度、价位与那天的昨收。
    const long = ['2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04', '2026-09-07', '2026-09-08', ...calendar]
    const old = matrixLimits(
      {
        calendar: long,
        stored: long.map(() => true),
        series: [
          series(
            '600519.XSHG',
            long.map(() => 10),
          ),
        ],
      },
      day,
      instrumentOf,
      rulesOf,
    )
    expect(old('600519.XSHG', 'Fake Moutai')).toEqual({ percent: 10, tick: 0.01, prevClose: 9 })
  })

  it('经连接器取：存档在数据目录里的快照，cn.auction 读得出来', async () => {
    folder = await mkdtemp(join(tmpdir(), 'ashare-auction-'))
    await createArchive({ dataDir: folder }).write(day, 'cn.auction.0925', snapshot('25', 8e7))
    const source = await connect(EVENING, folder)
    const table = await source.query!('cn.auction', { date: day }, signal)
    expect(table).toMatchObject({ dataset: 'cn.auction', source: { provider: 'tencent' } })
    expect(table.rows).toHaveLength(2)
  })
})

describe('解析与时区', () => {
  it('美东时间偏移：夏令时是 3 月第二个周日到 11 月第一个周日', () => {
    expect(easternOffset(2026, 3, 8)).toBe(-4)
    expect(easternOffset(2026, 3, 7)).toBe(-5)
    expect(easternOffset(2026, 11, 1)).toBe(-5)
    expect(easternOffset(2026, 10, 31)).toBe(-4)
    expect(easternOffset(2026, 7, 4)).toBe(-4)
    expect(easternOffset(2026, 11, 19)).toBe(-5)
  })

  it('新浪原文：空串的代码没有条目；国内期货昨结算是 0 时没有涨跌幅；日线收盘价认不出是格式变了', () => {
    const map = parseSinaFields('var hq_str_znb_A="x,1,2,3";\nvar hq_str_znb_B="";\nvar hq_str_gb_$vix="";')
    expect([...map.keys()]).toEqual(['znb_A'])
    const fields = Array.from({ length: 18 }, () => '')
    Object.assign(fields, { 0: 'n', 1: '085900', 8: '100', 10: '0', 17: '2026-10-22' })
    expect(sinaDomesticFuture('X0', fields).changePercent).toBeNull()
    expect(() => parseFuturesKline([['2026-10-22', '1', '2', '0', 'x', '1']])).toThrow('格式不对')
  })
})
