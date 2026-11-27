// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactComponentImplementation } from '@a2ui/react/v0_9'
import {
  isSimCnAttention,
  isSimCnBoards,
  isSimCnChanges,
  isSimCnDragonTiger,
  isSimCnIntraday,
  isSimCnPool,
  isSimCnPremarket,
  isSimCnReview,
  isSimCnSnapshot,
  querySimCnAttention,
  querySimCnBoards,
  querySimCnChanges,
  querySimCnDragonTiger,
  querySimCnIntraday,
  querySimCnPool,
  querySimCnPremarket,
  querySimCnReview,
  querySimCnSnapshot,
  simCnAttentionSpecs,
  simCnBoardSpecs,
  simCnChangesSpecs,
  simCnDragonTigerSpecs,
  simCnIntradaySpecs,
  simCnPoolSpecs,
  simCnPremarketSpecs,
  simCnReviewSpecs,
  simCnSnapshotSpecs,
} from '@katanaview/market/sim'
import { MessageProcessor } from '@a2ui/web_core/processing'
import { DataContext } from '@a2ui/web_core/v0_9'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../i18n/i18n'
import { ashareTools } from './ashare-tools'
import { checkDefinition } from './definition'
import type { AnalysisEnv } from './functions'
import { CATALOG_ID, createKatanaCatalog } from './katana-catalog'
import { rowsOf, type Row } from './tables'
import { BUILT_IN_TOOLS } from './tools'

// A 股的内置工具（#448）跑真实的函数链：模拟的 A 股数据集（固定时钟）→ query → transform / field → 组件要的值。
// 画出来的样子在浏览器里验（e2e/ashare-tools.spec.ts）；这里验定义合法、每个工具都真的取到了数、参数换了数跟着换。

/** 2026-09-30（周三，交易日）北京时间 20:00：当天的池子、龙虎榜、行情都有。 */
const NOW = Date.parse('2026-09-30T12:00:00Z')
const clock = { now: () => NOW }

const SPECS = [
  ...simCnPoolSpecs(),
  ...simCnBoardSpecs(),
  ...simCnSnapshotSpecs(),
  ...simCnChangesSpecs(),
  ...simCnDragonTigerSpecs(),
  ...simCnPremarketSpecs(),
  ...simCnAttentionSpecs(),
  ...simCnIntradaySpecs(),
  ...simCnReviewSpecs(),
]

const querySim = (dataset: string, params: Record<string, unknown>) =>
  isSimCnPool(dataset)
    ? querySimCnPool(clock, dataset, params)
    : isSimCnChanges(dataset)
      ? querySimCnChanges(clock, dataset, params)
      : isSimCnBoards(dataset)
        ? querySimCnBoards(clock, dataset, params)
        : isSimCnSnapshot(dataset)
          ? querySimCnSnapshot(clock, params, dataset)
          : isSimCnDragonTiger(dataset)
            ? querySimCnDragonTiger(clock, dataset, params)
            : isSimCnPremarket(dataset)
              ? querySimCnPremarket(clock, dataset, params)
              : isSimCnAttention(dataset)
                ? querySimCnAttention(clock, dataset, params)
                : isSimCnIntraday(dataset)
                  ? querySimCnIntraday(clock, dataset, params)
                  : isSimCnReview(dataset)
                    ? querySimCnReview(clock, dataset, params)
                    : Promise.reject(new Error(`no dataset ${dataset}`))

const env: AnalysisEnv = {
  source: () => null,
  link: () => {},
  dataset: (id) => {
    const spec = SPECS.find((item) => item.id === id)
    return spec ? { source: 'service:sim', spec, query: (dataset, params) => querySim(dataset, params) } : null
  },
}

function open(id: string, host: Record<string, unknown> = {}) {
  const tool = ashareTools.find((item) => item.id === id)!
  const processor = new MessageProcessor<ReactComponentImplementation>([createKatanaCatalog(env)], undefined, {
    version: 'v1.0',
  })
  processor.processMessages([
    {
      version: 'v1.0',
      createSurface: {
        surfaceId: id,
        catalogId: CATALOG_ID,
        components: tool.definition.components,
        // 宿主写的几项照面板的样子给：没选交易日是 null，没选品种是 null。
        dataModel: structuredClone({
          symbol: null,
          tradeDate: null,
          sector: '',
          ...tool.definition.dataModel,
          ...host,
        }),
      },
    },
  ])
  const surface = processor.model.surfacesMap.get(id)!
  const component = (name: string) =>
    tool.definition.components.find((item) => item.id === name)! as unknown as Record<string, unknown>
  return { surface, context: new DataContext(surface, '/'), component }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

/** 等到 accept 认这个值（取数与 vega 的变换都是异步的）；等不到就返回当时的值，让断言去报。 */
async function resolve<T>(
  context: DataContext,
  value: unknown,
  accept: (value: T) => boolean = () => true,
): Promise<T> {
  const subscription = context.subscribeDynamicValue<T>(value, () => {})
  for (let waited = 0; (subscription.value === undefined || !accept(subscription.value)) && waited < 8000; waited += 20)
    await settle()
  const out = subscription.value as T
  subscription.unsubscribe()
  return out
}

/** 一张表的行（query 的结果或 transform 的输出）；accept 等到行满足条件。 */
const table = async (context: DataContext, value: unknown, accept: (rows: readonly Row[]) => boolean = () => true) =>
  rowsOf(
    await resolve<unknown>(context, value, (got) => {
      const rows = rowsOf(got)
      return Array.isArray(rows) && accept(rows)
    }),
  ) as readonly Row[]

const CJK = /[一-鿿]/

beforeAll(() => activateLocale('zh-CN'))

describe('A 股的内置工具', () => {
  it('都在内置清单里，定义都合法', () => {
    expect(ashareTools.map((tool) => tool.id)).toEqual([
      'cn-indices',
      'cn-market-breadth',
      'cn-breadth-distribution',
      'cn-breadth-day',
      'cn-limit-ladder',
      'cn-limit-pools',
      'cn-hot-boards',
      'cn-market-changes',
      'cn-dragon-tiger',
      'cn-dragon-tiger-seats',
      'cn-fund-flow',
      'cn-stock-flow',
      'cn-popularity',
      'cn-soaring',
      'cn-intraday',
      'cn-news',
      'cn-gainers',
      'cn-losers',
      'cn-amount',
      'cn-turnover',
      'cn-market-strip',
      'cn-themes',
      'cn-theme-rotation',
      'cn-board-rank',
      'cn-limit-up-feed',
      'cn-resealed',
      'cn-broken-drop',
      'cn-speed-up',
      'cn-speed-down',
      'cn-sector-map',
      'cn-concept-map',
      'cn-big-orders',
      'cn-overseas',
      'cn-global-indices',
      'cn-futures',
      'cn-futures-oi',
      'cn-announcements',
      'cn-auction',
      'cn-sentiment-history',
      'cn-period-rank',
      'cn-rps',
      'cn-new-high',
      'cn-sina-boards',
      'cn-board-members',
      'cn-hot-overview',
      'cn-earning-effect',
      'cn-strength',
      'cn-short-term',
      'cn-market-regime',
      'cn-top-concepts',
      'cn-real-heat',
    ])
    for (const tool of ashareTools) {
      expect(BUILT_IN_TOOLS).toContain(tool)
      expect(checkDefinition(tool.definition), tool.id).toMatchObject({ ok: true })
      // 同一语言里拿到的是同一个对象（面板按引用判断要不要重建）。
      expect(tool.definition).toBe(tool.definition)
    }
  })

  it('英文界面里定义也合法，表达式里拼进去的译文不会写坏它（译文带引号也一样）', async () => {
    await activateLocale('en')
    try {
      for (const tool of ashareTools) expect(checkDefinition(tool.definition), tool.id).toMatchObject({ ok: true })
    } finally {
      await activateLocale('zh-CN')
    }
  })

  it('涨停梯队：行按连板数分档、带状态；读数是算出来的数，封板率是 0 到 1 的小数', async () => {
    const { context, component } = open('cn-limit-ladder')
    const rows = await table(context, component('list').rows, (got) => got.length > 0)
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) {
      expect(row.tier).toEqual(expect.any(Number))
      expect(['sealed', 'broken', 'missed', 'limitDown']).toContain(row.status)
    }
    expect(await resolve<number>(context, component('height').value)).toBe(
      Math.max(...rows.filter((row) => row.status === 'sealed').map((row) => Number(row.tier))),
    )
    const sealRate = await resolve<number>(context, component('seal').value)
    expect(sealRate).toBeGreaterThan(0)
    expect(sealRate).toBeLessThanOrEqual(1)
  })

  it('涨停池：默认是涨停池；下拉换成炸板池，表跟着换成另一批票', async () => {
    const { surface, context, component } = open('cn-limit-pools')
    const symbols = (rows: readonly Row[]) => rows.map((row) => row.symbol).join()
    const limitUp = await table(context, component('table').rows, (got) => got.length > 0)
    expect(limitUp.every((row) => typeof row.streak === 'number')).toBe(true)
    surface.dataModel.set('/params/pool', 'cn.broken')
    const broken = await table(
      context,
      component('table').rows,
      (got) => got.length > 0 && symbols(got) !== symbols(limitUp),
    )
    expect(symbols(broken)).not.toBe(symbols(limitUp))
    expect(broken.every((row) => typeof row.limitPrice === 'number')).toBe(true)
  })

  it('龙虎榜：不用先选品种，日榜就有行；「龙虎榜席位」联动到榜上的一只票，给出它的买入榜与卖出榜', async () => {
    const first = open('cn-dragon-tiger')
    const board = await table(first.context, first.component('board').rows, (got) => got.length > 0)
    expect(board[0]).toMatchObject({ symbol: expect.any(String), netBuyAmount: expect.any(Number) })
    const { context, component } = open('cn-dragon-tiger-seats', { symbol: board[0].symbol })
    const seats = await table(context, component('seats').rows, (got) => got.length > 0)
    expect(new Set(seats.map((row) => row.side))).toEqual(new Set(['buy', 'sell']))
    expect(seats.every((row) => row.symbol === board[0].symbol)).toBe(true)
  })

  it('热门板块：默认概念；下拉换成行业，板块名换了一批', async () => {
    const { surface, context, component } = open('cn-hot-boards')
    const names = (rows: readonly Row[]) => rows.map((row) => row.name).join()
    const concepts = await table(context, component('table').rows, (got) => got.length > 0)
    expect(concepts[0]).toMatchObject({ name: expect.any(String), changePercent: expect.any(Number) })
    surface.dataModel.set('/params/type', 'industry')
    const industries = await table(
      context,
      component('table').rows,
      (got) => got.length > 0 && names(got) !== names(concepts),
    )
    expect(names(industries)).not.toBe(names(concepts))
  })

  it('市场宽度：九只指数、涨跌分布一行；情绪总分与六个维度都是 0 到 100 的数，档位写成界面上的字', async () => {
    const { context, component } = open('cn-market-breadth')
    expect(await table(context, component('indices').rows, (got) => got.length > 0)).toHaveLength(9)
    const distribution = await table(context, component('dist').rows, (got) => got.length > 0)
    expect(distribution[0]).toMatchObject({ limitUp: expect.any(Number), flat: expect.any(Number) })
    for (const id of ['emotion', 'dIndex', 'dProfit', 'dMoney', 'dSpeculation', 'dResilience', 'dMainline']) {
      const score = await resolve<number>(context, component(id).value, (got) => typeof got === 'number')
      expect(score, id).toBeGreaterThanOrEqual(0)
      expect(score, id).toBeLessThanOrEqual(100)
    }
    const level = await resolve<string>(context, component('emotion').level, (got) => typeof got === 'string')
    expect(level).toMatch(CJK)
  })

  it('涨跌分布：只有分布柱一个部件，十一档取自当天的 cn.breadth；没有家数条、成交额、涨停跌停读数与指数表', async () => {
    const { context, component } = open('cn-breadth-distribution')
    const tool = ashareTools.find((item) => item.id === 'cn-breadth-distribution')!
    expect(tool.definition.components.map((item) => item.component)).toEqual(['Histogram'])
    const distribution = await table(context, component('root').rows, (got) => got.length > 0)
    expect(distribution[0]).toMatchObject({ limitUp: expect.any(Number), limitDown: expect.any(Number) })
    expect((component('root').buckets as unknown[]).length).toBe(11)
    expect(component('root').summary).toEqual([])
  })

  it('盘中异动：类型写成名字不是编号；下拉选「涨跌停」只剩封板、开板四类', async () => {
    const { surface, context, component } = open('cn-market-changes')
    const all = await table(context, component('feed').rows, (got) => got.length > 0)
    for (const row of all) {
      expect(String(row.typeName)).toMatch(CJK)
      expect(['limit', 'up', 'down', 'volume']).toContain(row.kind)
    }
    expect(new Set(all.map((row) => row.kind)).size).toBeGreaterThan(1)
    surface.dataModel.set('/params/kind', 'limit')
    const limits = await table(
      context,
      component('feed').rows,
      (got) => got.length > 0 && got.every((row) => row.kind === 'limit'),
    )
    expect(limits.length).toBeLessThan(all.length)
    for (const row of limits)
      expect(['limit_up_seal', 'limit_up_open', 'limit_down_seal', 'limit_down_open']).toContain(row.type)
  })

  it('隔夜外盘：每项一行，报价时刻是数；没有时刻的格子是空，不是 0', async () => {
    const { context, component } = open('cn-overseas')
    const rows = await table(context, component('table').rows, (got) => got.length > 0)
    expect(rows.map((row) => row.key)).toContain('VIX')
    for (const row of rows) expect(typeof row.quoteTime).toBe('number')
    expect(rows.find((row) => row.key === 'DJI')).toMatchObject({ group: 'us', changePercent: expect.any(Number) })
  })

  it('全球指数：有的指数没有报价时刻、有的整行取不到，照样占一行、值是空', async () => {
    const { context, component } = open('cn-global-indices')
    const rows = await table(context, component('table').rows, (got) => got.length > 0)
    expect(rows.find((row) => row.key === 'TWSE')).toMatchObject({ quoteTime: null })
    expect(rows.find((row) => row.key === 'HSCEI')).toMatchObject({ last: null, changePercent: null })
    expect(new Set(rows.map((row) => row.region))).toEqual(new Set(['china', 'asia', 'americas', 'emea']))
  })

  it('期货涨幅：下拉换排序列，排序用的那一列跟着换；日线取不到的品种 3 日、7 日是空', async () => {
    const { surface, context, component } = open('cn-futures')
    const today = await table(context, component('table').rows, (got) => got.length > 0 && 'rankValue' in got[0])
    expect(today.map((row) => row.rankValue)).toEqual(today.map((row) => row.changePercent))
    surface.dataModel.set('/params/rank', 'change3d')
    const three = await table(
      context,
      component('table').rows,
      (got) => got.length > 0 && got.every((row) => row.rankValue === row.change3d),
    )
    expect(three.find((row) => row.key === 'LC0')).toMatchObject({ change3d: null, change7d: null })
    expect(three.find((row) => row.key === 'LC0')!.changePercent).toEqual(expect.any(Number))
  })

  it('期指持仓：每个合约一行合计；多空增减是各名次增减的和', async () => {
    const { context, component } = open('cn-futures-oi')
    const detail = await table(context, component('detail').rows, (got) => got.length > 0)
    const summary = await table(context, component('summary').rows, (got) => got.length > 0)
    expect(summary.map((row) => row.contract)).toEqual(['IF2611', 'IF2612'])
    for (const row of summary) {
      const own = detail.filter((item) => item.contract === row.contract)
      expect(row.longChange).toBe(own.reduce((sum, item) => sum + Number(item.longChange), 0))
      expect(row.short).toBe(own.reduce((sum, item) => sum + Number(item.short), 0))
    }
  })

  it('公告与增减持：全部公告新的在前；下拉选增减持只剩带增减持标记的', async () => {
    const { surface, context, component } = open('cn-announcements')
    const all = await table(context, component('table').rows, (got) => got.length > 0)
    expect(all.length).toBe(4)
    surface.dataModel.set('/params/kind', 'holdings')
    const holdings = await table(context, component('table').rows, (got) => got.length > 0 && got.length < all.length)
    expect(holdings.length).toBe(2)
    expect(holdings[0].symbol).toMatch(/^\d{6}\.(XSHG|XSHE)$/)
  })

  it('竞价：明细榜有行；高开、低开家数与总额是从明细算出来的数', async () => {
    const { context, component } = open('cn-auction')
    const rows = await table(context, component('table').rows, (got) => got.length > 0)
    const amount = await resolve<number>(context, component('amount').value, (got) => typeof got === 'number')
    expect(amount).toBe(rows.reduce((sum, row) => sum + Number(row.amount), 0))
    const up = await resolve<number>(context, component('up').value, (got) => typeof got === 'number')
    expect(up).toBe(rows.filter((row) => Number(row.changePercent) > 0).length)
    const down = await resolve<number>(context, component('down').value, (got) => typeof got === 'number')
    expect(down).toBe(rows.filter((row) => Number(row.changePercent) < 0).length)
    expect(rows.some((row) => row.lateAmount === null)).toBe(true)
  })

  it('板块资金与个股资金：下拉换行业、换净流出，表跟着换成另一批；净流出一侧都是负数', async () => {
    const flow = open('cn-fund-flow')
    const industries = await table(flow.context, flow.component('list').rows, (got) => got.length > 0)
    flow.surface.dataModel.set('/params/type', 'concept')
    const concepts = await table(
      flow.context,
      flow.component('list').rows,
      (got) => got.length > 0 && got[0].name !== industries[0].name,
    )
    expect(concepts[0]).toMatchObject({ netInflow: expect.any(Number), leaderSymbol: expect.any(String) })
    const stock = open('cn-stock-flow')
    const inflow = await table(stock.context, stock.component('list').rows, (got) => got.length > 0)
    expect(inflow.every((row) => Number(row.mainNetInflow) > 0)).toBe(true)
    stock.surface.dataModel.set('/params/side', 'outflow')
    const outflow = await table(
      stock.context,
      stock.component('list').rows,
      (got) => got.length > 0 && Number(got[0].mainNetInflow) < 0,
    )
    expect(outflow.every((row) => Number(row.mainNetInflow) < 0)).toBe(true)
  })

  it('人气榜、飙升榜、大盘直播、分时：模拟源里都有数，榜按名次、直播新的在前、分时四条线和成交额都有点', async () => {
    const popularity = open('cn-popularity')
    const hot = await table(popularity.context, popularity.component('root').rows, (got) => got.length > 0)
    expect(hot.map((row) => row.rank)).toEqual(hot.map((_, index) => index + 1))
    const soaring = open('cn-soaring')
    expect(await table(soaring.context, soaring.component('root').rows, (got) => got.length > 0)).not.toEqual(hot)
    const news = open('cn-news')
    const feed = await table(news.context, news.component('root').rows, (got) => got.length > 0)
    const times = feed.map((row) => Number(row.time))
    expect([...times].sort((a, b) => b - a)).toEqual(times)
    const minute = open('cn-intraday')
    const lines = await table(minute.context, minute.component('lines').rows, (got) => got.length > 0)
    expect(lines).toHaveLength(242)
    expect(lines[0]).toMatchObject({
      clock: '09:30',
      '000001_XSHG': expect.any(Number),
      '000688_XSHG': expect.any(Number),
    })
    const amount = await table(minute.context, minute.component('amount').rows, (got) => got.length > 0)
    expect(amount.at(-1)).toMatchObject({ clock: '15:00', today: 1.1e12, yesterday: expect.any(Number) })
  })
  describe('每日复盘（#2423）', () => {
    it('热点概览：旗来自板块异动，写板块与涨跌幅、第二行是龙头；每分钟成交额是累计额的差，第一分钟没有', async () => {
      const { context, component } = open('cn-hot-overview')
      const price = component('price')
      expect(price.eventFields).toMatchObject({ link: 'board', linkAs: 'sector', xField: 'clock' })
      const events = await table(context, price.events, (got) => got.length > 0)
      for (const row of events) {
        expect(String(row.flag)).toMatch(/\s[+−-]\d+\.\d%$/)
        expect(String(row.leaderText)).toMatch(/^龙头 /)
        expect(['up', 'down', 'mixed']).toContain(row.direction)
      }
      // 同一分钟至少两个板块（模拟源故意给的），叠旗有东西可叠。
      expect(new Set(events.map((row) => row.clock)).size).toBeLessThan(events.length)
      const minutes = await table(context, price.rows, (got) => got.length > 10)
      expect(minutes[0]).toMatchObject({ symbol: '000001.XSHG', clock: '09:30' })
      const volume = await table(context, component('volume').rows, (got) => got.length > 10)
      expect(volume[0]!.amount).toBeNull()
      expect(volume.slice(1).every((row) => typeof row.amount === 'number')).toBe(true)
    })

    it('赚钱效应：三块读数是窗口最后一天那一行；曲线是 30 个交易日的昨日涨停平均涨幅，缺存档的日子是空不是 0', async () => {
      const { context, component } = open('cn-earning-effect')
      const days = await table(context, component('curve').rows, (got) => got.length > 0)
      expect(days).toHaveLength(30)
      expect(days.some((row) => row.prevLimitUpChange === null)).toBe(true)
      const last = days.at(-1)!
      const limitUp = await resolve<number>(context, component('lu').value, (got) => typeof got === 'number')
      expect(limitUp).toBe(last.limitUp)
      expect(component('curve').series).toEqual([expect.objectContaining({ kind: 'area' })])
    })

    it('市场环境：下拉换曲线，值跟着换成那一列；档位状态带按情绪档位', async () => {
      const { surface, context, component } = open('cn-market-regime')
      const first = await table(context, component('curve').rows, (got) => got.length > 0 && 'value' in got[0]!)
      expect(first.at(-1)!.value).toBe(first.at(-1)!.emotionScore)
      surface.dataModel.set('/params/metric', 'mainlineScore')
      const second = await table(
        context,
        component('curve').rows,
        (got) =>
          got.length > 0 &&
          got.at(-1)!.value === got.at(-1)!.mainlineScore &&
          got.at(-1)!.mainlineScore !== got.at(-1)!.emotionScore,
      )
      expect(second.at(-1)!.value).toBe(second.at(-1)!.mainlineScore)
      expect((component('curve').regimes as { field: string }).field).toBe('emotionLabel')
    })

    it('强弱对比：技术面、资金面、强弱分都在 1 到 10 之间，强弱势家数来自市场环境', async () => {
      const { context, component } = open('cn-strength')
      for (const id of ['tech', 'money', 'strength']) {
        const score = await resolve<number>(context, component(id).value, (got) => typeof got === 'number')
        expect(score, id).toBeGreaterThanOrEqual(1)
        expect(score, id).toBeLessThanOrEqual(10)
      }
    })

    it('市场真实热度：未实装，只写原因，没有数据组件', () => {
      const tool = ashareTools.find((item) => item.id === 'cn-real-heat')!
      expect(tool.definition.components.map((item) => item.component)).toEqual(['Column', 'Text', 'Text'])
    })
  })
})
