// SPDX-License-Identifier: AGPL-3.0-only
import {
  simAshareBoardMembers,
  simAshareBoardRotation,
  simAshareLimitLadder,
  simAshareMainline,
  simAshareMainlineLeaders,
  simAshareMarketPhase,
  simAsharePhaseSegments,
} from '@katanaview/data-engine'
import { simAbnormalRows, simTradeDate } from '@katanaview/market/sim'
import { CN_CYCLE_DATASETS } from '@katanaview/market/wire/cn/cycle'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { WireError } from '@katanaview/market/wire/protocol'
import { cycleInput, cycleRows, filledRows } from '../exchanges/ashare/cycle-rows.ts'
import { datesUntil } from './sim-ashare-universe.ts'

// 模拟行情的情绪周期阶段、主线、梯队、轮动、异动边缘（wire/cn/cycle.ts）：异动边缘用市场包的规则，其余计算在 Rust。
// 交易日一律从模拟市场的起点数起（sim-ashare-universe.ts），跟模拟行情的涨停池、K 线是同一个市场。
// 原生模块没编时照实报错，不拿别的数顶。

const PROVIDER = 'sim'
export const simCnCycleSpecs = (): DatasetSpec[] =>
  CN_CYCLE_DATASETS.map((definition) =>
    describeDataset(definition, {
      refresh: { kind: 'interval', seconds: 60 },
      origin: { provider: PROVIDER, official: false, note: 'Deterministic simulated data, not a real market' },
    }),
  )

export const isSimCnCycle = (dataset: string): boolean => CN_CYCLE_DATASETS.some((item) => item.id === dataset)

/** 同一天同一组参数的表是定的：留最近的几十张，看板几格同时刷新、60 秒一轮都不重算（一张要把模拟市场从起点跑一遍）。 */
const cache = new Map<string, DatasetRow[]>()
const CACHE_SIZE = 64

export async function querySimCnCycle(
  clock: { now(): number },
  dataset: string,
  params: Record<string, unknown>,
): Promise<DatasetTable> {
  const { definition, input } = cycleInput(dataset, params, CN_CYCLE_DATASETS)
  const now = clock.now()
  const date = simTradeDate(now, input.date)
  const key = JSON.stringify([dataset, date, input])
  let rows = cache.get(key)
  if (!rows) {
    try {
      if (dataset === 'cn.abnormalEdge') rows = simAbnormalRows(date)
      else if (dataset === 'cn.boardRankRotation') {
        rows = filledRows(
          definition,
          simAshareBoardRotation(datesUntil(date), input.days ?? 12, input.kind ?? 'concept'),
        )
      } else if (dataset === 'cn.themeMembers') {
        rows = input.board ? filledRows(definition, simAshareBoardMembers(datesUntil(date), input.board)) : []
        if (input.board && rows.length === 0)
          throw new WireError('invalid_request', `模拟板块里没有叫「${input.board}」的`)
      } else {
        const dates = datesUntil(date)
        rows = await cycleRows(definition, input, {
          marketPhase: (days) => simAshareMarketPhase(dates, days),
          phaseSegments: (days, filter) => simAsharePhaseSegments(dates, days, filter),
          limitLadder: (direction) => simAshareLimitLadder(dates, direction),
          mainline: (kind, filter) => simAshareMainline(dates, kind, filter),
          mainlineLeaders: (days, kind, filter) => simAshareMainlineLeaders(dates, days, kind, filter),
        })
      }
    } catch (error) {
      if (error instanceof WireError) throw error
      const text = error instanceof Error ? error.message : String(error)
      throw new WireError('source_error', text, { code: 'not_configured', text })
    }
    cache.set(key, rows)
    if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!)
  }
  return {
    dataset,
    asOf: Math.min(now, Date.parse(`${date}T07:00:00Z`)),
    availableAt: now,
    source: { provider: PROVIDER, fallback: false },
    rows,
  }
}
