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
  type AshareLadderDirection,
  type AshareMainlineFilter,
  type AshareMainlineKind,
} from '@katanaview/data-engine'
import { simTradeDate } from '@katanaview/market/sim'
import { CN_CYCLE_DATASETS } from '@katanaview/market/wire/cn/cycle'
import {
  describeDataset,
  type DatasetDefinition,
  type DatasetRow,
  type DatasetSpec,
  type DatasetTable,
} from '@katanaview/market/wire/dataset'
import { WireError } from '@katanaview/market/wire/protocol'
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

export const isSimCnCycle = (dataset: string): boolean =>
  CN_CYCLE_DATASETS.some((definition) => definition.id === dataset)

/** 按字段表出行：napi 把 Rust 的 None 给成没有这个键，表里缺数一律是 null。 */
const filled = (definition: DatasetDefinition, rows: readonly Record<string, unknown>[]): DatasetRow[] =>
  rows.map((row) => Object.fromEntries(definition.fields.map(({ name }) => [name, row[name] ?? null])) as DatasetRow)

function native(definition: DatasetDefinition, work: () => readonly Record<string, unknown>[]): DatasetRow[] {
  try {
    return filled(definition, work())
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error)
    throw new WireError('source_error', text, { code: 'not_configured', text })
  }
}

/** 同一天同一组参数的表是定的：留最近的几十张，看板几格同时刷新、60 秒一轮都不重算（一张要把模拟市场从起点跑一遍）。 */
const cache = new Map<string, DatasetRow[]>()
const CACHE_SIZE = 64
function remembered(key: string, make: () => DatasetRow[]): DatasetRow[] {
  const hit = cache.get(key)
  if (hit) return hit
  const rows = make()
  cache.set(key, rows)
  if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!)
  return rows
}

export async function querySimCnCycle(
  clock: { now(): number },
  dataset: string,
  params: Record<string, unknown>,
): Promise<DatasetTable> {
  const definition = CN_CYCLE_DATASETS.find((item) => item.id === dataset)
  if (!definition) throw new WireError('not_found', `模拟行情没有数据集 ${dataset}`)
  const parsed = definition.params.safeParse(params)
  if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
  const input = parsed.data as {
    date?: string
    days?: number
    kind?: AshareMainlineKind
    direction?: AshareLadderDirection
    board?: string
    minMembers?: number
    maxMembers?: number
    blacklist?: string
  }
  const filter: AshareMainlineFilter = {
    ...(input.minMembers === undefined ? {} : { minMembers: input.minMembers }),
    ...(input.maxMembers === undefined ? {} : { maxMembers: input.maxMembers }),
    ...(input.blacklist === undefined
      ? {}
      : {
          blacklist: input.blacklist
            .split(/[,，、;；\s]+/)
            .map((item) => item.trim())
            .filter(Boolean),
        }),
  }
  const now = clock.now()
  const date = simTradeDate(now, input.date)
  const rows = remembered(JSON.stringify([dataset, date, input]), () => build(definition))
  return {
    dataset,
    asOf: Math.min(now, Date.parse(`${date}T07:00:00Z`)),
    availableAt: now,
    source: { provider: PROVIDER, fallback: false },
    rows,
  }

  function build(definition: DatasetDefinition): DatasetRow[] {
    let rows: DatasetRow[]
    switch (dataset) {
      case 'cn.marketPhase': {
        const days = input.days ?? 60
        rows = native(definition, () => simAshareMarketPhase(datesUntil(date), days))
        break
      }
      case 'cn.phaseSegments': {
        const days = input.days ?? 120
        rows = native(definition, () =>
          simAsharePhaseSegments(datesUntil(date), days, filter).map(({ leaderSymbol, leaderName, ...row }) => ({
            ...row,
            symbol: leaderSymbol,
            name: leaderName,
          })),
        )
        break
      }
      case 'cn.mainlineLeaders': {
        const days = input.days ?? 20
        rows = native(definition, () =>
          simAshareMainlineLeaders(datesUntil(date), days, input.kind ?? 'concept', filter),
        )
        break
      }
      case 'cn.limitLadder':
        rows = native(definition, () => simAshareLimitLadder(datesUntil(date), input.direction ?? 'up'))
        break
      case 'cn.boardRankRotation': {
        const days = input.days ?? 12
        rows = native(definition, () => simAshareBoardRotation(datesUntil(date), days, input.kind ?? 'concept'))
        break
      }
      case 'cn.themeMembers':
        rows = input.board ? native(definition, () => simAshareBoardMembers(datesUntil(date), input.board!)) : []
        // 跟真实服务一样：没有这个名字的板块是参数错，不是空表。
        if (input.board && rows.length === 0)
          throw new WireError('invalid_request', `模拟板块里没有叫「${input.board}」的`)
        break
      case 'cn.mainline':
        rows = native(definition, () =>
          simAshareMainline(datesUntil(date), input.kind ?? 'concept', filter).map(
            ({ leaderSymbol, leaderName, ...row }) => ({ ...row, symbol: leaderSymbol, name: leaderName }),
          ),
        )
        break
      default:
        rows = native(definition, () => simAshareAbnormalEdge(datesUntil(date)))
    }
    return rows
  }
}
