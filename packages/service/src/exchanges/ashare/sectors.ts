// SPDX-License-Identifier: AGPL-3.0-only
// 板块分析（#2645，标准定义在 market wire/cn/sectors.ts，算法在 market 的 cn-sectors.ts）：板块轮动矩阵 cn.boardRotation、板块龙头 cn.boardLeaders。
// 只用新浪一家的板块（#2167 的实现决定 4）：
// - 轮动矩阵：今天的板块行情问上游（sina-flow.ts 的 cn.fundFlow），往日的读日序列存档（day-series.ts 每个交易日 15:05 后存的 cn.fundFlow.<类型>）。
//   上游只给当天，没存档的日子补不回来：那天整列空着，原因写进 missing（存档里记着的失败原因，或「没有存档」），不拿别的日子顶。
// - 板块龙头：成分与行情取 cn.boardMembers（board-members.ts），量比取全市场快照，连板数取涨停梯队里封住的那一档。快照或梯队取不到时那一项按缺算（量比缺、连板 0），
//   不让整张表失败：龙头分里它们只占 7% 与 3%（权重出处见 cn-sectors.ts）。

import { cnBoardLeaderRows, cnBoardRotationRows, type RotationDay } from '@katanaview/market/cn-sectors'
import { previousTradingDay } from '@katanaview/market/rules'
import { CN_BOARD_LEADERS, CN_BOARD_ROTATION, CN_ROTATION_DAYS } from '@katanaview/market/wire/cn/sectors'
import type { CnBoardType } from '@katanaview/market/wire/cn/boards'
import { describeDataset, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import type { SeriesStore } from './day-series.ts'
import { beijingDate } from './periods.ts'
import { tradeDate } from './pools.ts'

export const sectorSpecs = (): DatasetSpec[] => [
  describeDataset(CN_BOARD_ROTATION, {
    refresh: { kind: 'interval', seconds: 600 },
    origin: {
      provider: 'sina',
      official: false,
      note: 'Sina sector quotes; past days come from this machine’s daily archive, days never stored are empty',
    },
  }),
  describeDataset(CN_BOARD_LEADERS, {
    refresh: { kind: 'interval', seconds: 60 },
    origin: {
      provider: 'sina',
      official: false,
      note: 'Sina sector members, volume ratio from the market snapshot, boards from the limit-up ladder',
    },
  }),
]

export type SectorOptions = {
  fundFlow: (type: CnBoardType) => Promise<DatasetTable>
  members: (board: string) => Promise<DatasetTable>
  snapshot: () => Promise<DatasetTable>
  ladder: () => Promise<DatasetTable>
  series?: SeriesStore
  now?: () => number
}

export function createSectors(options: SectorOptions) {
  const now = options.now ?? Date.now

  async function day(type: CnBoardType, date: string, today: string): Promise<RotationDay> {
    if (date === today) {
      try {
        return { date, rows: (await options.fundFlow(type)).rows }
      } catch (error) {
        return { date, missing: error instanceof Error ? error.message : String(error) }
      }
    }
    const key = `cn.fundFlow.${type}`
    const entry = await options.series?.get(date, key)
    if (entry) return { date, rows: entry.table.rows }
    const failure = (await options.series?.failures())?.find((item) => item.date === date && item.key === key)
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 缺数的原因原样给人看，同 day-series.ts 的「没有存档」
    return { date, missing: failure ? `那天没存上：${failure.reason}` : '本机没有这一天的存档（上游只给当天的）' }
  }

  async function rotation(type: CnBoardType, days: number | undefined, requested: string | undefined) {
    const at = now()
    const end = tradeDate(requested, at)
    const dates = [end]
    while (dates.length < (days ?? CN_ROTATION_DAYS.default)) dates.unshift(previousTradingDay(dates[0]!, 'cn'))
    const today = beijingDate(at)
    const rows = cnBoardRotationRows(await Promise.all(dates.map((date) => day(type, date, today))))
    return {
      dataset: CN_BOARD_ROTATION.id,
      asOf: at,
      availableAt: at,
      source: { provider: 'sina', fallback: false },
      rows,
    } satisfies DatasetTable
  }

  async function leaders(board: string): Promise<DatasetTable> {
    const at = now()
    if (!board)
      return {
        dataset: CN_BOARD_LEADERS.id,
        asOf: at,
        availableAt: at,
        source: { provider: 'sina', fallback: false },
        rows: [],
      }
    const [members, snapshot, ladder] = await Promise.all([
      options.members(board),
      options.snapshot().catch(() => null),
      options.ladder().catch(() => null),
    ])
    const ratio = new Map(snapshot?.rows.map((row) => [String(row.symbol), row.volumeRatio]) ?? [])
    const sealed = new Map(
      ladder?.rows.filter((row) => row.status === 'sealed').map((row) => [String(row.symbol), row.tier]) ?? [],
    )
    const rows = cnBoardLeaderRows(
      members.rows,
      (symbol) => (typeof ratio.get(symbol) === 'number' ? (ratio.get(symbol) as number) : null),
      (symbol) => (ladder ? (typeof sealed.get(symbol) === 'number' ? (sealed.get(symbol) as number) : 0) : null),
    )
    return { ...members, dataset: CN_BOARD_LEADERS.id, rows }
  }

  return { rotation, leaders }
}
