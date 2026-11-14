// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactComponentImplementation } from '@a2ui/react/v0_9'
import {
  isSimCnBoards,
  isSimCnChanges,
  isSimCnDragonTiger,
  isSimCnPool,
  isSimCnSnapshot,
  querySimCnBoards,
  querySimCnChanges,
  querySimCnDragonTiger,
  querySimCnPool,
  querySimCnSnapshot,
  simCnBoardSpecs,
  simCnChangesSpecs,
  simCnDragonTigerSpecs,
  simCnPoolSpecs,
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
      'cn-broken-open',
      'cn-resealed',
      'cn-limit-down',
      'cn-broken-drop',
      'cn-speed-up',
      'cn-speed-down',
      'cn-limit-up-pool',
      'cn-prev-limit-up',
      'cn-sector-map',
      'cn-concept-map',
      'cn-big-orders',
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
})
