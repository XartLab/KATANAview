// SPDX-License-Identifier: AGPL-3.0-only
import {
  simAshareAbnormalEdge,
  simAshareBoardMembers,
  simAshareBoardRotation,
  simAshareLimitLadder,
  simAshareMainline,
  simAshareMainlineLeaders,
  simAshareMarketPhase,
  simAsharePhaseSegments,
} from '@katanaview/data-engine'
import { simTradeDate } from '@katanaview/market/sim'
import { CN_CYCLE_DATASETS } from '@katanaview/market/wire/cn/cycle'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { WireError } from '@katanaview/market/wire/protocol'
import { cycleInput, cycleRows, isCycleDataset } from '../exchanges/ashare/cycle-rows.ts'
import { datesUntil } from './sim-ashare-universe.ts'

// 模拟行情的情绪周期阶段、主线、梯队、轮动、异动边缘（wire/cn/cycle.ts）：数与计算都在 Rust（data-engine 的 src/ashare/），这里只排交易日、转成表。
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

export const isSimCnCycle = isCycleDataset

/** 同一天同一组参数的表是定的：留最近的几十张，看板几格同时刷新、60 秒一轮都不重算（一张要把模拟市场从起点跑一遍）。 */
const cache = new Map<string, DatasetRow[]>()
const CACHE_SIZE = 64

export async function querySimCnCycle(
  clock: { now(): number },
  dataset: string,
  params: Record<string, unknown>,
): Promise<DatasetTable> {
  const { definition, input } = cycleInput(dataset, params)
  const now = clock.now()
  const date = simTradeDate(now, input.date)
  const key = JSON.stringify([dataset, date, input])
  let rows = cache.get(key)
  if (!rows) {
    const dates = datesUntil(date)
    try {
      rows = await cycleRows(definition, input, {
        marketPhase: (days) => simAshareMarketPhase(dates, days),
        phaseSegments: (days, filter) => simAsharePhaseSegments(dates, days, filter),
        limitLadder: (direction) => simAshareLimitLadder(dates, direction),
        abnormalEdge: () => simAshareAbnormalEdge(dates),
        mainline: (kind, filter) => simAshareMainline(dates, kind, filter),
        mainlineLeaders: (days, kind, filter) => simAshareMainlineLeaders(dates, days, kind, filter),
        boardRotation: (days, kind) => simAshareBoardRotation(dates, days, kind),
        boardMembers: (board) => simAshareBoardMembers(dates, board),
      })
    } catch (error) {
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
