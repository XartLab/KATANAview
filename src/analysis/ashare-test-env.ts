// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactComponentImplementation } from '@a2ui/react/v0_9'
import {
  isSimCnAttention,
  isSimCnBoards,
  isSimCnChanges,
  isSimCnDragonTiger,
  isSimCnHistory,
  isSimCnIntraday,
  isSimCnMarketStats,
  isSimCnPool,
  isSimCnPremarket,
  isSimCnReview,
  isSimCnSnapshot,
  isSimCnSignals,
  querySimCnAttention,
  querySimCnBoards,
  querySimCnChanges,
  querySimCnDragonTiger,
  querySimCnHistory,
  querySimCnIntraday,
  querySimCnMarketStats,
  querySimCnPool,
  querySimCnPremarket,
  querySimCnReview,
  querySimCnSnapshot,
  querySimCnSignals,
  simCnAttentionSpecs,
  simCnBoardSpecs,
  simCnChangesSpecs,
  simCnDragonTigerSpecs,
  simCnHistorySpecs,
  simCnIntradaySpecs,
  simCnMarketStatsSpecs,
  simCnPoolSpecs,
  simCnPremarketSpecs,
  simCnReviewSpecs,
  simCnSnapshotSpecs,
  simCnSignalSpecs,
} from '@katanaview/market/sim'
import { MessageProcessor } from '@a2ui/web_core/processing'
import { DataContext } from '@a2ui/web_core/v0_9'
import { ashareTools } from './ashare-tools'
import type { AnalysisEnv } from './functions'
import { CATALOG_ID, createKatanaCatalog } from './katana-catalog'
import { rowsOf, type Row } from './tables'

// A 股内置工具的测试夹具（ashare-tools.test.ts 与 ashare-render.test.tsx 共用）：模拟的 A 股数据集（固定时钟）接成 AnalysisEnv，
// 把一个工具的定义开成 A2UI surface，再按组件的属性把值求出来。只给测试用。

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
  ...simCnHistorySpecs(),
  ...simCnReviewSpecs(),
  ...simCnMarketStatsSpecs(),
  ...simCnSignalSpecs(),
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
                  : isSimCnHistory(dataset)
                    ? querySimCnHistory(clock, dataset, params)
                    : isSimCnReview(dataset)
                      ? querySimCnReview(clock, dataset, params)
                      : isSimCnMarketStats(dataset)
                        ? querySimCnMarketStats(clock, dataset, params)
                        : isSimCnSignals(dataset)
                          ? querySimCnSignals(clock, dataset, params)
                          : Promise.reject(new Error(`no dataset ${dataset}`))

export const env: AnalysisEnv = {
  source: () => null,
  link: () => {},
  dataset: (id) => {
    const spec = SPECS.find((item) => item.id === id)
    return spec
      ? { source: 'service:sim', clock: 'live', spec, query: (dataset, params) => querySim(dataset, params) }
      : null
  },
}

export function open(id: string, host: Record<string, unknown> = {}) {
  const tool = ashareTools.find((item) => item.id === id)!
  const processor = new MessageProcessor<ReactComponentImplementation>([createKatanaCatalog(env)], undefined, {
    version: '1.0',
  })
  processor.processMessages([
    {
      version: '1.0',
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

export const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

/** 等到 accept 认这个值（取数与 vega 的变换都是异步的）；等不到就返回当时的值，让断言去报。 */
export async function resolve<T>(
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
export const table = async (
  context: DataContext,
  value: unknown,
  accept: (rows: readonly Row[]) => boolean = () => true,
) =>
  rowsOf(
    await resolve<unknown>(context, value, (got) => {
      const rows = rowsOf(got)
      return Array.isArray(rows) && accept(rows)
    }),
  ) as readonly Row[]
