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
  type AshareMainlineKind,
} from '@katanaview/data-engine'
import { previousTradingDay } from '@katanaview/market/rules'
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

// 模拟行情的情绪周期阶段、主线、异动边缘（wire/cn/cycle.ts）：数与计算都在 Rust（data-engine 的 src/ashare/），这里只排交易日、转成表。
// 原生模块没编时照实报错，不拿别的数顶。

const PROVIDER = 'sim'
/** 情绪周期的预热天数：EMA 约 5 日、阶段确认 2 日、回看 5 日，再加连板要从头走出来；40 天够（sim 的单测里周期约 41 天）。 */
const WARMUP = 40
/** 主线与梯队要先走出连板数：最高连板在模拟里很少超过 15 板，往前走 30 天。 */
const MAINLINE_RUN = 30

export const simCnCycleSpecs = (): DatasetSpec[] =>
  CN_CYCLE_DATASETS.map((definition) =>
    describeDataset(definition, {
      refresh: { kind: 'interval', seconds: 60 },
      origin: { provider: PROVIDER, official: false, note: 'Deterministic simulated data, not a real market' },
    }),
  )

export const isSimCnCycle = (dataset: string): boolean =>
  CN_CYCLE_DATASETS.some((definition) => definition.id === dataset)

function tradingDays(end: string, count: number): string[] {
  const dates = [end]
  while (dates.length < count) dates.unshift(previousTradingDay(dates[0], 'cn'))
  return dates
}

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
  }
  const now = clock.now()
  const date = simTradeDate(now, input.date)
  let rows: DatasetRow[]
  switch (dataset) {
    case 'cn.marketPhase': {
      const days = input.days ?? 60
      rows = native(definition, () => simAshareMarketPhase(tradingDays(date, days + WARMUP), days))
      break
    }
    case 'cn.phaseSegments': {
      const days = input.days ?? 120
      rows = native(definition, () =>
        simAsharePhaseSegments(tradingDays(date, days + WARMUP), days).map(({ leaderSymbol, leaderName, ...row }) => ({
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
        simAshareMainlineLeaders(tradingDays(date, days + MAINLINE_RUN), days, input.kind ?? 'concept'),
      )
      break
    }
    case 'cn.limitLadder':
      rows = native(definition, () => simAshareLimitLadder(tradingDays(date, MAINLINE_RUN), input.direction ?? 'up'))
      break
    case 'cn.boardRankRotation': {
      const days = input.days ?? 12
      rows = native(definition, () =>
        simAshareBoardRotation(tradingDays(date, days + MAINLINE_RUN), days, input.kind ?? 'concept'),
      )
      break
    }
    case 'cn.themeMembers':
      rows = input.board
        ? native(definition, () => simAshareBoardMembers(tradingDays(date, MAINLINE_RUN), input.board!))
        : []
      break
    case 'cn.mainline':
      rows = native(definition, () =>
        simAshareMainline(tradingDays(date, MAINLINE_RUN), input.kind ?? 'concept').map(
          ({ leaderSymbol, leaderName, ...row }) => ({ ...row, symbol: leaderSymbol, name: leaderName }),
        ),
      )
      break
    default:
      rows = native(definition, () => simAshareAbnormalEdge(date))
  }
  return {
    dataset,
    asOf: Math.min(now, Date.parse(`${date}T07:00:00Z`)),
    availableAt: now,
    source: { provider: PROVIDER, fallback: false },
    rows,
  }
}
