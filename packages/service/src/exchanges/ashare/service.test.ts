// SPDX-License-Identifier: AGPL-3.0-only
// 整个连接器打在本机的假上游上（dev/fake-ashare.ts）：目录、K 线的路由与分段、备源、实时行情、盘后包找最近一天与落盘。不连外网。
import { textOf } from '@katanaview/market/wire/message'
import type { ServedSource } from '@katanaview/market/wire/source'
import type { ServiceClock } from '@katanaview/market/wire/clock'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { createHistoryCache } from '@katanaview/market/history-cache'
import { type Quote24h } from '@katanaview/market/instruments'
import { FAKE_SECURITIES, fakeDay, startFakeAshare, type FakeAshare } from '../../dev/fake-ashare.ts'
import { candidateDays } from './directory.ts'
import { ashareAdapter, ashareInfo, type AshareOptions } from './index.ts'

let fake: FakeAshare | undefined
let folder: string | undefined
afterEach(async () => {
  await fake?.close()
  fake = undefined
  if (folder) await rm(folder, { recursive: true, force: true })
  folder = undefined
})

const utc = (text: string) => Date.parse(`${text}Z`)
/** 2026-10-22（周四）北京时间 20:00：当天的盘后包已经发布。 */
const EVENING = utc('2026-10-22T12:00:00')
const signal = new AbortController().signal
const clock: ServiceClock = { now: () => EVENING, every: () => () => {} }

async function connect(options: Omit<AshareOptions, 'endpoints'> = {}, at = EVENING): Promise<ServedSource> {
  fake = await startFakeAshare({ now: () => at })
  return ashareAdapter({ endpoints: fake.endpoints, now: () => at, ...options }).open(clock)
}

const paths = (prefix: string) => fake!.requests.filter((path) => path.startsWith(prefix))

describe('能力声明', () => {
  it('一个连接供沪、深、北三个交易所；K 线只列原生周期（不合成）；逐笔、订单簿、回放写明还没有', () => {
    const info = ashareInfo()
    expect(info.venues).toEqual(['XSHG', 'XSHE', 'BJSE'])
    expect(info.capabilities.bars).toEqual({
      ok: true,
      intervals: { list: ['M1', 'M5', 'M15', 'M30', 'H1', 'D', 'W', 'MN'], synthesized: [] },
      adjust: true,
    })
    expect(info.capabilities.quotes?.ok).toBe(true)
    expect(info.capabilities.trades?.ok).toBe(false)
    expect(textOf(info.capabilities.replay?.reason?.text ?? '')).toContain('回放')
  })
})

describe('复权（#460）', () => {
  // 假上游的新浪 hfq.js：600519 在 2024-06-19 起因子 8.2、2025-06-26 起 8.5（之前是 1）。
  const day = (date: string) => utc(`${date}T00:00:00`)

  it('前、后复权由不复权的日线乘新浪的后复权因子算：前复权按最新因子 8.5 折算，因子一天只问一次', async () => {
    const source = await connect()
    const request = { symbol: '600519.XSHG', interval: 'D', end: day('2025-07-10'), limit: 400, signal }
    const raw = await source.feed!.getBars(request)
    const forward = await source.feed!.getBars({ ...request, adjust: 'forward' })
    const backward = await source.feed!.getBars({ ...request, adjust: 'backward' })
    expect(raw.length).toBeGreaterThan(300)
    expect(raw[0].time).toBeLessThan(day('2024-06-19'))
    const factor = (time: number) => (time >= day('2025-06-26') ? 8.5 : time >= day('2024-06-19') ? 8.2 : 1)
    raw.forEach((bar, index) => {
      expect(forward[index].time).toBe(bar.time)
      expect(forward[index].close).toBeCloseTo((bar.close * factor(bar.time)) / 8.5, 10)
      expect(forward[index].open).toBeCloseTo((bar.open * factor(bar.time)) / 8.5, 10)
      expect(backward[index].close).toBeCloseTo(bar.close * factor(bar.time), 10)
      // 量不调。
      expect(forward[index].volume).toBe(bar.volume)
    })
    expect(paths('/sina/')).toEqual(['/sina/sh600519/hfq.js'])
    // 周线的复权从复权好的日线合：周一开盘就是那周第一根日线的前复权开盘。
    const weeks = await source.feed!.getBars({ ...request, interval: 'W', limit: 10, adjust: 'forward' })
    const week = weeks.at(-1)!
    const first = forward.find((bar) => bar.time >= week.time)!
    expect(week.open).toBeCloseTo(first.open, 10)
    expect(paths('/sina/')).toHaveLength(1)
  })

  it('指数没有除权，复权了也不变、不问新浪', async () => {
    const source = await connect()
    const request = { symbol: '000001.XSHG', interval: 'D', limit: 5, signal }
    expect(await source.feed!.getBars({ ...request, adjust: 'forward' })).toEqual(await source.feed!.getBars(request))
    expect(paths('/sina/')).toEqual([])
  })

  it('ETF：因子由东方财富的分红与拆分折算记录合成，不问新浪；拆分 1:2 从折算日的下一根起正好差一倍，最后一次之后不调', async () => {
    // 假上游的东方财富：510300 在 2024-01-18、2025-06-18 派现，2024-09-20 折算 1:2。
    const source = await connect()
    const request = {
      symbol: '510300.XSHG',
      interval: 'D',
      start: day('2023-12-01'),
      end: day('2025-07-10'),
      limit: 400,
      signal,
    }
    const raw = await source.feed!.getBars(request)
    const forward = await source.feed!.getBars({ ...request, adjust: 'forward' })
    const ratio = (date: string, after: boolean) => {
      const index = after
        ? raw.findIndex((bar) => bar.time > day(date))
        : raw.findLastIndex((bar) => bar.time <= day(date))
      return forward[index].close / raw[index].close
    }
    expect(ratio('2024-09-20', false) / ratio('2024-09-20', true)).toBeCloseTo(0.5, 10)
    expect(ratio('2025-06-18', true)).toBe(1)
    expect(ratio('2024-01-17', false)).toBeLessThan(ratio('2024-01-18', true))
    expect(paths('/emfund/')).toEqual(['/emfund/fhsp_510300.html'])
    expect(paths('/sina/')).toEqual([])
  })
})

describe('品种目录', () => {
  it('盘中从上市日增补新股，底包已有的代码不重复，新股等待订阅报价', async () => {
    const now = () => utc('2026-10-22T02:00:00')
    fake = await startFakeAshare({
      now,
      listings: [
        { code: '301639', date: '2026-10-22', name: 'IPO' },
        { code: '301640', date: '2026-10-23', name: 'Tomorrow' },
        { code: '600519', date: '2026-10-22', name: 'Duplicate' },
      ],
    })
    const source = ashareAdapter({ endpoints: fake.endpoints, now }).open(clock)
    const { instruments, quotes } = await source.directory!()
    expect(paths('/tdx/')).toEqual(['/tdx/20261021.zip'])
    expect(instruments.find((item) => item.ref === '301639.XSHE')?.name).toBe('IPO')
    expect(instruments.some((item) => item.ref === '301640.XSHE')).toBe(false)
    expect(instruments.filter((item) => item.ref === '600519.XSHG')).toHaveLength(1)
    expect(quotes.has('301639.XSHE')).toBe(false)
  })
  it('来自最近一天的盘后包：股票、ETF、指数进目录，回购与通达信板块不进；行情是那天的收盘', async () => {
    const source = await connect()
    const { instruments, quotes } = await source.directory!()
    expect(instruments.map((item) => item.ref).sort()).toEqual(
      [
        '000001.XSHG',
        '000001.XSHE',
        '000004.XSHE',
        '300750.XSHE',
        '399001.XSHE',
        '510300.XSHG',
        '600519.XSHG',
        '688981.XSHG',
        '920992.BJSE',
      ].sort(),
    )
    expect(paths('/tdx/')).toEqual(['/tdx/20261022.zip'])
    const moutai = quotes.get('600519.XSHG')!
    expect(moutai.last).toBeGreaterThan(0)
    expect(moutai).not.toHaveProperty('prevClose')
  })

  it('17:30 之前不找当天的；当天找不到（404）往前找上一个交易日', async () => {
    expect(candidateDays(utc('2026-10-22T08:00:00'))[0]).toBe('2026-10-21')
    expect(candidateDays(EVENING)[0]).toBe('2026-10-22')
    // 国庆后第一个交易日早上：上一个交易日是节前的 09-30。
    expect(candidateDays(utc('2026-10-08T01:00:00')).slice(0, 2)).toEqual(['2026-09-30', '2026-09-29'])
    // 假上游 18:00 才发布当天的包：17:40 时当天的 404，往前找到前一天。
    fake = await startFakeAshare({ now: () => utc('2026-10-22T09:40:00'), publishAt: 18 * 60 })
    const source = ashareAdapter({ endpoints: fake.endpoints, now: () => utc('2026-10-22T09:40:00') }).open(clock)
    await source.directory!()
    expect(paths('/tdx/')).toEqual(['/tdx/20261022.zip', '/tdx/20261021.zip'])
  })

  it('给了数据目录：包存一份，再开一个连接器不再下载；只留最新的一个', async () => {
    folder = await mkdtemp(join(tmpdir(), 'ashare-'))
    const source = await connect({ dataDir: folder })
    await source.directory!()
    expect(await readdir(join(folder, 'ashare', 'tdx'))).toEqual(['20261022.zip'])
    const again = ashareAdapter({ endpoints: fake!.endpoints, now: () => EVENING, dataDir: folder }).open(clock)
    await again.directory!()
    expect(paths('/tdx/')).toHaveLength(1)
  })

  it('上游拒绝时目录报原因，不给空目录冒充', async () => {
    const source = await connect()
    fake!.fail('tdx', 403)
    await expect(source.directory!()).rejects.toThrow('通达信盘后包：上游拒绝（403）')
  })
})

describe('K 线', () => {
  it('沪深走腾讯不复权：没给区间时一次取最近的；量是股', async () => {
    const source = await connect()
    const bars = await source.feed!.getBars({ symbol: '600519.XSHG', interval: 'D', limit: 5, signal })
    expect(bars).toHaveLength(5)
    expect(bars.at(-1)!.time).toBe(utc('2026-10-22T00:00:00'))
    expect(paths('/tencent/')).toEqual(['/tencent/appstock/app/newfqkline/get?param=sh600519,day,,,5,'])
    expect(bars.every((bar) => bar.volume % 100 === 0)).toBe(true)
  })

  it('要得多就从 end 往回一段一段拉（每段不超过 640 根），拼起来不重不漏', async () => {
    const source = await connect()
    const bars = await source.feed!.getBars({ symbol: '600519.XSHG', interval: 'D', limit: 1000, signal })
    expect(bars).toHaveLength(1000)
    expect(new Set(bars.map((bar) => bar.time)).size).toBe(1000)
    expect(bars.every((bar, index) => index === 0 || bar.time > bars[index - 1].time)).toBe(true)
    expect(paths('/tencent/').length).toBeGreaterThan(1)
    expect(paths('/tencent/').every((path) => path.endsWith(',640,'))).toBe(true)
  })

  it('给了 end：只要 end 之前的', async () => {
    const source = await connect()
    const end = utc('2026-09-30T00:00:00')
    const bars = await source.feed!.getBars({ symbol: '600519.XSHG', interval: 'D', end, limit: 10, signal })
    expect(bars).toHaveLength(10)
    expect(bars.at(-1)!.time).toBe(end)
  })

  it('历史日线走块缓存：同一段第二次不再问上游', async () => {
    const historyCache = createHistoryCache({ wall: () => EVENING })
    const source = await connect({ historyCache })
    // 日线的块是 UTC 对齐的 28 天（2026-08-27 起的那块到 09-24 止），整块过完了才存。
    const request = { symbol: '600519.XSHG', interval: 'D', end: utc('2026-09-18T00:00:00'), limit: 10, signal }
    const first = await source.feed!.getBars(request)
    expect(first).toHaveLength(10)
    const asked = paths('/tencent/').length
    expect(asked).toBeGreaterThan(0)
    expect(await source.feed!.getBars(request)).toEqual(first)
    expect(paths('/tencent/')).toHaveLength(asked)
  })

  it('北交所走东方财富', async () => {
    const source = await connect()
    const bars = await source.feed!.getBars({ symbol: '920992.BJSE', interval: 'D', limit: 3, signal })
    expect(bars).toHaveLength(3)
    expect(paths('/tencent/')).toEqual([])
    expect(paths('/eastmoney/')[0]).toContain('secid=0.920992&klt=101&fqt=0')
    // 没给起点也不用 beg=0（东方财富那时不管 lmt、回全部历史）：按根数往回估一个起点。
    const begin = new URL(paths('/eastmoney/')[0], 'http://x').searchParams.get('beg')
    expect(begin).toMatch(/^\d{8}$/)
    expect(begin).not.toBe('0')
  })

  it('腾讯失败时用新浪、再用东方财富补；都失败时报各家的原因', async () => {
    const source = await connect()
    fake!.fail('tencent', 500)
    const bars = await source.feed!.getBars({ symbol: '600519.XSHG', interval: 'D', limit: 3, signal })
    expect(bars).toHaveLength(3)
    expect(paths('/sina-kline')[0]).toContain('symbol=sh600519')
    fake!.fail('sina-kline', 500)
    expect(await source.feed!.getBars({ symbol: '600519.XSHG', interval: 'D', limit: 3, signal })).toEqual(bars)
    expect(paths('/eastmoney/')[0]).toContain('secid=1.600519')
    fake!.fail('eastmoney', 403)
    await expect(source.feed!.getBars({ symbol: '000001.XSHE', interval: 'D', limit: 3, signal })).rejects.toThrow(
      /腾讯.*备源也没取到：新浪 K 线.*；东方财富行情（push2）：上游拒绝（403）/,
    )
  })

  it('不提供的周期、不是 A 股的品种直接说', async () => {
    const source = await connect()
    await expect(source.feed!.getBars({ symbol: '600519.XSHG', interval: 'H4', limit: 3, signal })).rejects.toThrow(
      '不提供这个周期',
    )
    await expect(source.feed!.getBars({ symbol: 'BTCUSDT.BINANCE', interval: 'D', limit: 3, signal })).rejects.toThrow(
      '不是 A 股的品种',
    )
  })

  it('实时：轮询最近两根，先推一次；拉取失败报状态、不推假柱', async () => {
    const source = await connect()
    const bars: number[] = []
    const statuses: [boolean, string | undefined][] = []
    const stop = source.feed!.subscribeBars(
      { symbol: '600519.XSHG', interval: 'D' },
      (bar) => bars.push(bar.time),
      (live, message) => statuses.push([live, message === undefined ? undefined : textOf(message)]),
    )
    await expect.poll(() => bars.length).toBe(2)
    expect(statuses).toEqual([[true, undefined]])
    stop()
    fake!.fail('tencent', 500)
    fake!.fail('eastmoney', 500)
    fake!.fail('sina-kline', 500)
    const failed: [boolean, string | undefined][] = []
    const stopFailed = source.feed!.subscribeBars(
      { symbol: '000001.XSHE', interval: 'D' },
      () => {},
      (live, message) => failed.push([live, message === undefined ? undefined : textOf(message)]),
    )
    await expect.poll(() => failed.length).toBe(1)
    expect(failed[0][0]).toBe(false)
    // 哪家为什么不行不写在这里，记在「最近一次取数」里。
    expect(failed[0][1]).toBe('行情断了，会自动重试')
    stopFailed()
  })
})

describe('实时行情', () => {
  it('订阅时先推一次，带交易所口径的昨收；不认识的代码没有条目', async () => {
    const source = await connect()
    const pushes: Map<string, Quote24h>[] = []
    const stop = source.subscribeQuotes!(['600519.XSHG', '920992.BJSE', '999999.XSHG'], (quotes) =>
      pushes.push(new Map(quotes)),
    )
    await expect.poll(() => pushes.length).toBe(1)
    stop()
    expect([...pushes[0].keys()].sort()).toEqual(['600519.XSHG', '920992.BJSE'])
    const moutai = pushes[0].get('600519.XSHG')!
    expect(moutai.prevClose).toBeGreaterThan(0)
    expect(moutai.quoteVolume).toBeGreaterThan(0)
    // 交易所口径的涨跌停价照原样带上（假上游按昨收 ±10% 给）：新股不设涨跌幅、跟踪 20% 品种的 ETF 都只有它说得准（#2168 审查）。
    expect(moutai.limitUp).toBeCloseTo(moutai.prevClose! * 1.1, 2)
    expect(moutai.limitDown).toBeCloseTo(moutai.prevClose! * 0.9, 2)
    expect(paths('/qt/')).toEqual(['/qt/q=sh600519,bj920992,sh999999'])
  })

  it('腾讯的涨跌停价留空时不带 limitUp / limitDown，界面回到规则表算，不当成不设涨跌幅（#2180 复审）', async () => {
    fake = await startFakeAshare({ now: () => EVENING, blankLimits: ['600519'] })
    const source = ashareAdapter({ endpoints: fake.endpoints, now: () => EVENING }).open(clock)
    const pushes: Map<string, Quote24h>[] = []
    const stop = source.subscribeQuotes!(['600519.XSHG', '920992.BJSE'], (quotes) => pushes.push(new Map(quotes)))
    await expect.poll(() => pushes.length).toBe(1)
    stop()
    const moutai = pushes[0].get('600519.XSHG')!
    expect(moutai.prevClose).toBeGreaterThan(0)
    expect('limitUp' in moutai || 'limitDown' in moutai).toBe(false)
    expect(pushes[0].get('920992.BJSE')!.limitUp).toBeGreaterThan(0)
  })
})

describe('数据集', () => {
  it('能力声明里有 cn.snapshot 与 cn.indices', () => {
    const info = ashareInfo()
    expect(info.capabilities.query?.ok).toBe(true)
    expect(info.datasets?.map((spec) => spec.id)).toEqual([
      'cn.limitUp',
      'cn.broken',
      'cn.limitDown',
      'cn.prevLimitUp',
      'cn.ladder',
      'cn.sentiment',
      'cn.limitUpReasons',
      'cn.themes',
      'cn.themeMatrix',
      'cn.dragonTiger',
      'cn.dragonTigerSeats',
      'cn.dragonTigerDay',
      'cn.dragonTigerStocks',
      'cn.dragonTigerSeatTrades',
      'cn.snapshot',
      'cn.indices',
      'cn.adjustFactors',
      'cn.changes',
      'cn.boardChanges',
      'cn.boards',
      'cn.themeMembers',
      'cn.boardRankRotation',
      'cn.breadth',
      'cn.fundFlow',
      'cn.stockFlow',
      'cn.hotStocks',
      'cn.intraday',
      'cn.minuteFeatures',
      'cn.minuteReplay',
      'cn.turnoverProjection',
      'cn.news',
      'cn.keyNews',
      'cn.overseas',
      'cn.globalIndices',
      'cn.futures',
      'cn.futuresOI',
      'cn.announcements',
      'cn.auction',
      'cn.auctionQueue',
      'cn.nearLimit',
      'cn.auctionRecap',
      'cn.auctionBase',
      'cn.periodRank',
      'cn.rps',
      'cn.newHigh',
      'cn.emotionStocks',
      'cn.formulaHits',
      'cn.formulaCounts',
      'cn.bullHistory',
      'cn.bullPath',
      'cn.abnormalEdge',
      'cn.boardMembers',
      'cn.sentimentHistory',
      'cn.regime',
      'cn.earnings',
      'cn.shortTerm',
      'cn.marketStats',
      'cn.marketTrend',
      'cn.dailyBars',
      'cn.financials',
      'cn.events',
      'cn.dailyDigest',
      'cn.closeCompare',
      'cn.intradaySignals',
      'cn.speed',
      'cn.regimeHistory',
      'cn.marketPhase',
      'cn.phaseSegments',
      'cn.mainline',
      'cn.mainlineLeaders',
      'cn.limitLadder',
    ])
  })

  it('没有日线存档时，周期、主线和梯队说明为什么没有数据', async () => {
    const source = await connect()
    for (const id of ['cn.marketPhase', 'cn.phaseSegments', 'cn.mainline', 'cn.mainlineLeaders', 'cn.limitLadder'])
      await expect(source.query!(id, {}, signal), id).rejects.toMatchObject({
        code: 'source_error',
        reason: { code: 'not_ready' },
      })
  })

  it('全市场快照：只有股票（ETF、指数不进），单位换成元与股，带板块；asOf 是行情时间', async () => {
    const source = await connect()
    const table = await source.query!('cn.snapshot', {}, signal)
    expect(table.rows.map((row) => String(row.symbol)).sort((a, b) => a.localeCompare(b))).toEqual([
      '000001.XSHE',
      '000004.XSHE',
      '300750.XSHE',
      '600519.XSHG',
      '688981.XSHG',
      '920992.BJSE',
    ])
    const moutai = table.rows.find((row) => row.symbol === '600519.XSHG')!
    const star = table.rows.find((row) => row.symbol === '688981.XSHG')!
    expect(moutai).toMatchObject({ name: '贵州茅台', board: 'main', turnoverRate: 0.5, volumeRatio: 1.2 })
    // 主板的量是手 × 100，科创板本来就是股；成交额是第 35 位的元；市值是亿元 × 1 亿。
    expect(moutai.volume).toBe(Number(moutai.amount) / Number(moutai.last))
    expect(star.volume).toBe(Number(star.amount) / Number(star.last))
    expect(moutai.marketCap).toBe(1500 * 2_000_000)
    expect(moutai.floatMarketCap).toBe(1500 * 1_000_000)
    expect(table.asOf).toBe(utc('2026-10-22T07:00:03'))
    expect(table.availableAt).toBe(EVENING)
    expect(table.source).toEqual({ provider: 'tencent', fallback: false })

    const bse = await source.query!('cn.snapshot', { venue: 'BJSE' }, signal)
    expect(bse.rows.map((row) => row.symbol)).toEqual(['920992.BJSE'])
    // 盘后 10 分钟内给缓存的那张，不再问一遍全市场。
    expect(paths('/qt/')).toHaveLength(1)
  })

  it('主要指数：九个一行一个；上游漏掉的照样占一行、各列空着', async () => {
    const source = await connect()
    const table = await source.query!('cn.indices', {}, signal)
    expect(table.rows).toHaveLength(9)
    expect(table.rows.slice(0, 3)).toEqual([
      expect.objectContaining({ symbol: '000001.XSHG', name: '上证指数' }),
      expect.objectContaining({ symbol: '399001.XSHE', name: '深证成指' }),
      { symbol: '399006.XSHE', name: null, last: null, changePercent: null, amount: null },
    ])
  })

  it('全市场快照：快照里漏掉的股票不悄悄少行，行情各列是空', async () => {
    fake = await startFakeAshare({ now: () => EVENING, missingQuotes: ['600519'] })
    const source = ashareAdapter({ endpoints: fake.endpoints, now: () => EVENING }).open(clock)
    const table = await source.query!('cn.snapshot', {}, signal)
    expect(table.rows).toHaveLength(6)
    expect(table.rows.find((row) => row.symbol === '600519.XSHG')).toEqual({
      symbol: '600519.XSHG',
      name: '贵州茅台',
      board: 'main',
      last: null,
      changePercent: null,
      open: null,
      high: null,
      low: null,
      prevClose: null,
      amount: null,
      volume: null,
      turnoverRate: null,
      volumeRatio: null,
      marketCap: null,
      floatMarketCap: null,
    })
  })

  it('取不到：原因写清楚，不回空表也不拼残缺的表；参数不对、没有的数据集各自报错', async () => {
    const source = await connect()
    fake!.fail('qt', 403)
    await expect(source.query!('cn.snapshot', {}, signal)).rejects.toMatchObject({
      code: 'source_error',
      reason: { code: 'error' },
      message: expect.stringContaining('403'),
    })
    await expect(source.query!('cn.snapshot', { venue: 'XNYS' }, signal)).rejects.toMatchObject({
      code: 'invalid_request',
    })
    await expect(source.query!('cn.unknown', {}, signal)).rejects.toMatchObject({ code: 'not_found' })
  })

  it('复权因子：经新浪取，按日期从早到晚', async () => {
    const source = await connect()
    const table = await source.query!('cn.adjustFactors', { symbol: '600519.XSHG' }, signal)
    expect(table).toMatchObject({ dataset: 'cn.adjustFactors', source: { provider: 'sina', fallback: false } })
    expect(table.rows.map((row) => row.factor)).toEqual([1, 8.2, 8.5])
    expect(paths('/sina')).toEqual(['/sina/sh600519/hfq.js'])
  })
})

describe('资金流向、人气榜、分时、快讯（#1801）', () => {
  /** 2026-10-22（周四）北京时间 10:00：盘中，分时到 10:00。 */
  const MORNING = utc('2026-10-22T02:00:00')

  it('板块资金流向：新浪的小数换成百分数，按净流入从多到少排，领涨股换成 ref', async () => {
    const source = await connect()
    const table = await source.query!('cn.fundFlow', { type: 'industry' }, signal)
    expect(table).toMatchObject({ dataset: 'cn.fundFlow', source: { provider: 'sina', fallback: false } })
    expect(table.rows.map((row) => [row.rank, row.code, row.netInflow])).toEqual([
      [1, 'new_fake1', 2.5e9],
      [2, 'new_fake2', 1e8],
      [3, 'new_fake3', -1.5e9],
    ])
    expect(table.rows[0]).toMatchObject({ changePercent: 1.2, netRatio: 25, leaderSymbol: '600519.XSHG' })
    expect(paths('/sinamf/')[0]).toContain('MoneyFlow.ssl_bkzj_bk?')
    expect(paths('/sinamf/')[0]).toContain('fenlei=0')
    // 同一刷新周期里再要一次，给缓存的（几个格子共用一次上游请求）。
    await source.query!('cn.fundFlow', { type: 'industry' }, signal)
    expect(paths('/sinamf/')).toHaveLength(1)
    await expect(source.query!('cn.fundFlow', { type: 'region' }, signal)).rejects.toMatchObject({
      code: 'invalid_request',
    })
  })

  it('个股资金流向：只留股票（ETF 筛掉），主力净流入与占比来自 r0；净流出按上游的升序', async () => {
    const source = await connect()
    const inflow = await source.query!('cn.stockFlow', {}, signal)
    expect(inflow.rows.map((row) => row.symbol)).toEqual(['600519.XSHG', '300750.XSHE', '688981.XSHG'])
    expect(inflow.rows[0]).toMatchObject({ rank: 1, mainNetInflow: 8.1e8, mainNetRatio: 8.1, changePercent: 5 })
    expect(paths('/sinamf/')[0]).toContain('sort=r0_net&asc=0')
  })

  it('人气榜与飙升榜：按上游名次，标签与概念原样，上游的解读不收', async () => {
    const source = await connect()
    const popular = await source.query!('cn.hotStocks', { list: 'popularity' }, signal)
    expect(popular.rows.map((row) => [row.rank, row.symbol, row.tag])).toEqual([
      [1, '300750.XSHE', '2 days 2 boards'],
      [2, '600519.XSHG', null],
      [3, '688981.XSHG', 'On the list'],
    ])
    expect(popular.rows[0]).toMatchObject({ changePercent: 10, heat: 1056047, rankChange: 0 })
    expect(popular.rows[0].concepts).toBe('Fake concept X、Fake concept Y')
    expect(JSON.stringify(popular.rows)).not.toContain('commentary')
    const soaring = await source.query!('cn.hotStocks', { list: 'soaring' }, signal)
    expect(soaring.rows.map((row) => row.symbol)).toEqual(['688981.XSHG', '600519.XSHG'])
    expect(paths('/thshot/').map((path) => new URLSearchParams(path.split('?')[1]).get('list_type'))).toEqual([
      'normal',
      'skyrocket',
    ])
  })

  it('分时：不写品种是五个指数，到此刻为止；对上昨天同一时刻的累计成交额，涨跌按昨收算', async () => {
    const source = await connect({}, MORNING)
    const table = await source.query!('cn.intraday', {}, signal)
    const symbols = [...new Set(table.rows.map((row) => row.symbol))]
    expect(symbols).toEqual(['000001.XSHG', '399001.XSHE', '399006.XSHE', '000688.XSHG', '399106.XSHE'])
    const sh = table.rows.filter((row) => row.symbol === '000001.XSHG')
    // 09:30 一点加 09:31–10:00 的 30 点。
    expect(sh.map((row) => row.clock)).toEqual([
      '09:30',
      ...Array.from({ length: 30 }, (_, i) => `09:${31 + i}`.replace('09:60', '10:00')),
    ])
    expect(sh[0]).toMatchObject({ time: utc('2026-10-22T01:30:00'), cumAmount: 1e9, prevCumAmount: 8e8 })
    expect(sh.at(-1)!.time).toBe(MORNING)
    expect(table.asOf).toBe(MORNING)
    const { prevClose } = fakeDay(FAKE_SECURITIES[3], '2026-10-22')
    expect(sh[0].changePercent).toBeCloseTo(((sh[0].price as number) / prevClose - 1) * 100, 3)
    expect(paths('/tencent/appstock/app/day/query')).toHaveLength(5)
    const one = await source.query!('cn.intraday', { symbol: '600519.XSHG' }, signal)
    expect(new Set(one.rows.map((row) => row.symbol))).toEqual(new Set(['600519.XSHG']))
    await expect(source.query!('cn.intraday', { symbol: '600519' }, signal)).rejects.toMatchObject({
      code: 'invalid_request',
    })
  })

  it('快讯：三家归并、新的在前，写明哪几家报的；会员内容、英文版、广告不收', async () => {
    const source = await connect()
    const table = await source.query!('cn.news', {}, signal)
    expect(table.rows.map(({ title, sources }) => ({ title, sources }))).toEqual([
      { title: 'Fake headline 3', sources: 'eastmoney' },
      { title: 'Fake headline 2', sources: 'jin10,eastmoney' },
      { title: 'Fake telegraph 9', sources: 'cls' },
      { title: 'Fake headline 1', sources: 'eastmoney' },
    ])
    // 标题、正文、时刻是金十那条的；重点与关联的股票几家合起来。
    expect(table.rows[1]).toMatchObject({
      summary: '',
      important: true,
      symbols: '600519.XSHG',
      time: EVENING - 6 * 60_000,
    })
    expect(table.rows[2]).toMatchObject({ important: true, symbols: '600519.XSHG', subjects: 'Fake theme' })
    expect(table).toMatchObject({ asOf: EVENING - 60_000, source: { provider: 'jin10+cls+eastmoney' } })
    expect(table.source.incomplete).toBeUndefined()
  })

  it('快讯一家坏了照给别家并写明缺谁，重点资讯同样；三家都坏了才失败', async () => {
    const source = await connect()
    fake!.fail('cls', 502)
    const table = await source.query!('cn.news', {}, signal)
    expect(table.rows.map((row) => row.sources)).toEqual(['eastmoney', 'jin10,eastmoney', 'eastmoney'])
    expect(table.source.incomplete).toContain('Market news unavailable (cls): ')
    const key = await source.query!('cn.keyNews', {}, signal)
    expect(key.source).toMatchObject({
      provider: 'jin10+eastmoney+cninfo',
      incomplete: expect.stringContaining('Market news unavailable (cls): '),
    })
    const down = await connect()
    for (const upstream of ['jin10', 'cls', 'emnews'] as const) fake!.fail(upstream, 502)
    await expect(down.query!('cn.news', {}, signal)).rejects.toMatchObject({
      message: expect.stringMatching(/金十快讯.*财联社电报.*东方财富快讯/),
    })
  })
})

describe('东方财富按域名分请求口（#1801）', () => {
  it('东方财富按域名分请求口：push2 连败三次熔断了，push2ex 的涨停池照样取得到', async () => {
    const source = await connect()
    // 北交所的日线走 push2 一族。
    const bars = () => source.feed!.getBars({ symbol: '920992.BJSE', interval: 'D', limit: 3, signal })
    fake!.fail('eastmoney', 502)
    fake!.fail('sina-kline', 502)
    for (let i = 0; i < 3; i++) await expect(bars()).rejects.toThrow('东方财富行情（push2）：上游回了 502')
    await expect(bars()).rejects.toThrow('连续 3 次失败')
    const pool = await source.query!('cn.limitUp', {}, signal)
    expect(pool.rows.length).toBeGreaterThan(0)
  })
})
