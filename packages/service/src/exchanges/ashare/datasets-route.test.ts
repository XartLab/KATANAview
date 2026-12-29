// SPDX-License-Identifier: AGPL-3.0-only
// 能力路由（#1614）不能丢数据集：ashareAdapter 拆成「内置 provider + 路由层」之前，内置的 query 支持下面这 28 个数据集
// （前 22 个自 main 的 b984dc9a7，packages/service/src/exchanges/ashare/index.ts 的 query：isMarketDataset 的两个、cn.adjustFactors、cn.changes、cn.boards、
// cn.fundFlow、cn.stockFlow、cn.hotStocks、cn.intraday、cn.news，加上 CN_POOLS、CN_DERIVED、涨停原因、题材、题材矩阵、涨跌分布、龙虎榜的数据集）。
// 名单写死当基线：少一个、多一个都红；每一个都经路由层走到内置的取数，拿到的表与路由出现之前同形（dataset 编号对、来源写明），
// 并且不管能力怎么选源，数据集都还是内置的取（数据集的选源是另一套，偏好 datasetSources）。不连外网：打在本机的假上游上。
import { WireError } from '@katanaview/market/wire/protocol'
import { type DatasetTable } from '@katanaview/market/wire/dataset'
import { type ServiceClock } from '@katanaview/market/wire/clock'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { startFakeAshare, type FakeAshare } from '../../dev/fake-ashare.ts'
import { simAshareProviders } from '../../dev/sim-source.ts'
import { ashareAdapter, ashareInfo } from './index.ts'
import { createRoutingStore } from './routing.ts'

const BASELINE: ReadonlyArray<readonly [id: string, params: Record<string, unknown>]> = [
  ['cn.snapshot', {}],
  ['cn.indices', {}],
  ['cn.adjustFactors', { symbol: '600519.XSHG' }],
  ['cn.changes', { types: ['rocket_launch'] }],
  ['cn.boards', { type: 'concept' }],
  ['cn.fundFlow', { type: 'industry' }],
  ['cn.stockFlow', {}],
  ['cn.hotStocks', { list: 'popularity' }],
  ['cn.intraday', {}],
  // 两市预测成交（#2739）：同 cn.intraday 的腾讯分时。
  ['cn.turnoverProjection', {}],
  ['cn.news', {}],
  // 重点资讯：快讯与公告两路一起取，归并在 data-engine。
  ['cn.keyNews', {}],
  ['cn.limitUp', {}],
  ['cn.broken', {}],
  ['cn.limitDown', {}],
  ['cn.prevLimitUp', {}],
  ['cn.ladder', {}],
  ['cn.sentiment', {}],
  ['cn.limitUpReasons', {}],
  ['cn.themes', {}],
  ['cn.themeMatrix', {}],
  ['cn.breadth', {}],
  ['cn.dragonTiger', {}],
  ['cn.dragonTigerSeats', { symbol: '600519.XSHG' }],
  // 龙虎榜做深（#2463）：全日席位与上榜个股。
  ['cn.dragonTigerDay', {}],
  ['cn.dragonTigerStocks', {}],
  // 席位透视（#2663）：营业部近一月上榜（不写营业部是空表）。
  ['cn.dragonTigerSeatTrades', {}],
  // 盘前与场外（#2166）：基线之后新增的六个。
  ['cn.overseas', {}],
  ['cn.globalIndices', {}],
  ['cn.futures', {}],
  ['cn.futuresOI', {}],
  ['cn.announcements', {}],
  ['cn.auction', {}],
  // 指数页（#2661）：日 K。
  ['cn.dailyBars', { symbol: '000001.XSHG' }],
  ['cn.auctionRecap', {}],
  // 财务报表（#2756）：假上游回「没有数据」，内置报上游原因（not_ready），不是 not_found。
  ['cn.financials', { symbol: '600519.XSHG' }],
  // A 股事件日历（#2699）。
  ['cn.events', {}],
  // 盘中异动聚合与 5 分钟涨速（#2689）。
  ['cn.intradaySignals', {}],
  ['cn.speed', {}],
  // 盘中分钟信号（#3043）：腾讯分时加一分钟 K。
  ['cn.minuteFeatures', { symbol: '600519.XSHG' }],
  [
    'cn.minuteReplay',
    { feature: 'volRatio1', op: 'gte', threshold: 3, symbols: ['600519.XSHG'], start: '2026-10-20', end: '2026-10-22' },
  ],
]

// 日线存档、情绪走势与市场环境走势这几张（#2167、#2703）、竞价基准（#2762）要本机存档里有数据才有表，空存档时写「还没攒够」，不在这条「走到内置取数得到同形表」的基线里；
// 它们的取数与报错在 history.test.ts、bull-history.test.ts 测。选股公式的两张（#2733）同样由日线存档算。
// 每日复盘的四张（#2423）同理：板块异动要先取个股异动再逐板块取成分，另有自己的测试（board-changes.test.ts、review.test.ts）。

const ARCHIVE_BASED = [
  'cn.periodRank',
  'cn.rps',
  'cn.newHigh',
  'cn.emotionStocks',
  'cn.abnormalEdge',
  'cn.boardMembers',
  'cn.sentimentHistory',
  'cn.boardChanges',
  'cn.regime',
  'cn.earnings',
  'cn.shortTerm',
  'cn.regimeHistory',
  'cn.dailyDigest',
  'cn.closeCompare',
  // 情绪周期、主线、日线梯队（#2969）：在 cycle-tables.test.ts 测。
  'cn.marketPhase',
  'cn.phaseSegments',
  'cn.mainline',
  'cn.mainlineLeaders',
  'cn.limitLadder',
  // 大盘指标与趋势强度（#2654）：往日与走势要本机存档，取数在 market-trend.test.ts 测。
  'cn.marketStats',
  'cn.marketTrend',
  'cn.bullHistory',
  'cn.bullPath',
  'cn.formulaHits',
  'cn.formulaCounts',
  'cn.auctionBase',
  'cn.auctionQueue',
  'cn.nearLimit',
  // 板块往日的日线存档（board-days.test.ts 测）。

  'cn.boardRankRotation',
  // 要给板块名（tencent-boards.test.ts 测）。

  'cn.themeMembers',
]

let fake: FakeAshare | undefined
afterEach(async () => {
  await fake?.close()
  fake = undefined
})

const EVENING = Date.parse('2026-10-22T12:00:00Z')
const clock: ServiceClock = { now: () => EVENING, every: () => () => {} }
const signal = new AbortController().signal

async function open(withSim: boolean) {
  fake = await startFakeAshare({ now: () => EVENING })
  const router = ashareAdapter({
    endpoints: fake.endpoints,
    now: () => EVENING,
    routing: createRoutingStore({}),
    ...(withSim ? { providers: simAshareProviders() } : {}),
  })
  return router
}

describe('A 股数据集在路由层之后一个不少', () => {
  it('基线名单与能力声明里的数据集一致（不多不少、不重复）', () => {
    expect(new Set(BASELINE.map(([id]) => id)).size).toBe(BASELINE.length)
    expect(
      ashareInfo()
        .datasets!.map((spec) => spec.id)
        .sort(),
    ).toEqual([...BASELINE.map(([id]) => id), ...ARCHIVE_BASED].sort())
  })

  it('每一个都经路由层走到内置的取数，表同形', { timeout: 120_000 }, async () => {
    const source = (await open(false)).open(clock)
    const tables = new Map<string, DatasetTable>()
    // 各家上游各有各的限频队列，并发取，总时间由最慢的一家定。
    await Promise.all(
      BASELINE.map(async ([id, params]) => {
        const table = await source.query!(id, params, signal).catch((error: unknown) => {
          // 假上游给不出的，也得是内置报的上游原因，不能是「没有这个数据集」。
          expect(error, id).toBeInstanceOf(WireError)
          expect((error as WireError).code, id).not.toBe('not_found')
          return null
        })
        if (!table) return
        expect(table.dataset, id).toBe(id)
        expect(table.source.provider, id).toBeTruthy()
        tables.set(id, table)
      }),
    )
    // 假上游能给的数据集不能比 main 上少：这些在拆分之前的单测里都有表。
    for (const id of [
      'cn.snapshot',
      'cn.indices',
      'cn.adjustFactors',
      'cn.changes',
      'cn.boards',
      'cn.fundFlow',
      'cn.stockFlow',
      'cn.hotStocks',
      'cn.intraday',
      'cn.news',
      'cn.limitUp',
      'cn.limitUpReasons',
      'cn.themes',
      'cn.breadth',
      'cn.dragonTiger',
    ])
      expect(tables.has(id), `${id} 应该取得到表`).toBe(true)
  })

  it('能力都指到别的源以后，数据集还是内置的取（不跟能力路由走）', async () => {
    const router = await open(true)
    for (const capability of ['directory', 'bars.daily', 'quotes', 'adjustFactors'] as const)
      expect(await router.routing.select(capability, 'sim')).toEqual({ ok: true })
    const source = router.open(clock)
    const snapshot = await source.query!('cn.snapshot', {}, signal)
    expect(snapshot.dataset).toBe('cn.snapshot')
    expect(snapshot.source.provider).not.toBe('sim')
    const factors = await source.query!('cn.adjustFactors', { symbol: '600519.XSHG' }, signal)
    // 复权因子数据集取内置的新浪因子；能力路由的 adjustFactors 指到了模拟行情，两者互不影响。
    expect(factors.rows.length).toBeGreaterThan(0)
  })
})
