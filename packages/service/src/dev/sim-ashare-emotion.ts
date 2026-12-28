// SPDX-License-Identifier: AGPL-3.0-only
import { simAshareEmotion, type AshareEmotionDay } from '@katanaview/data-engine'
import { simTradeDate } from '@katanaview/market/sim'
import { CN_EMOTION_STOCKS } from '@katanaview/market/wire/cn/history'
import { describeDataset, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { WireError } from '@katanaview/market/wire/protocol'
import { datesUntil } from './sim-ashare-universe.ts'

// 模拟行情的情绪曲线（大面、大肉、压力高度）与明细 cn.emotionStocks：模拟全市场与计算都在 Rust（ashare/sim.rs 的 emotion），
// 跟真实源走同一个 emotion.rs。模拟市场只留最近 130 天的日 K，更早的日子这三列是空。

const PROVIDER = 'sim'
/** 模拟市场留下的日 K 天数（market.rs 的 SHARED_KEEP）。 */
const KEPT_DAYS = 130

export const simCnEmotionSpecs = (): DatasetSpec[] => [
  describeDataset(CN_EMOTION_STOCKS, {
    refresh: { kind: 'once' },
    origin: { provider: PROVIDER, official: false, note: 'Deterministic simulated data, not a real market' },
  }),
]

export const isSimCnEmotion = (dataset: string): boolean => dataset === CN_EMOTION_STOCKS.id

function emotionDays(end: string, keep: number): AshareEmotionDay[] {
  try {
    return simAshareEmotion(datesUntil(end), Math.min(keep, KEPT_DAYS))
  } catch (error) {
    if (error instanceof WireError) throw error
    const text = error instanceof Error ? error.message : String(error)
    throw new WireError('source_error', text, { code: 'not_configured', text })
  }
}

export async function querySimCnEmotion(
  clock: { now(): number },
  params: Record<string, unknown>,
): Promise<DatasetTable> {
  const parsed = CN_EMOTION_STOCKS.params.safeParse(params)
  if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
  const now = clock.now()
  const date = simTradeDate(now, parsed.data.date)
  const day = emotionDays(date, 1).at(-1)
  const asOf = Math.min(now, Date.parse(`${date}T07:00:00Z`))
  return {
    dataset: CN_EMOTION_STOCKS.id,
    asOf,
    availableAt: asOf,
    source: { provider: PROVIDER, fallback: false },
    rows: (day?.members ?? []).map((member) => ({ ...member, prevStreak: member.prevStreak ?? null, date })),
  }
}

/**
 * 情绪走势的表补上大面、大肉、压力高度三列，最新高度（maxStreak）也换成同一个模拟市场的（按日期对上那天）；
 * 模拟里故意缺档的那天照旧整行空着。
 */
export function withSimEmotion(table: DatasetTable): DatasetTable {
  const dates = table.rows.map((row) => String(row.date))
  const end = dates.at(-1)
  if (!end) return table
  const byDate = new Map(emotionDays(end, dates.length).map((day) => [day.date, day]))
  return {
    ...table,
    rows: table.rows.map((row) => {
      const day = row.missing ? undefined : byDate.get(String(row.date))
      return {
        ...row,
        ...(day ? { maxStreak: day.latestHeight ?? null } : {}),
        bigLoss: day?.bigLoss ?? null,
        bigGain: day?.bigGain ?? null,
        pressureHeight: day?.pressureHeight ?? null,
      }
    }),
  }
}
