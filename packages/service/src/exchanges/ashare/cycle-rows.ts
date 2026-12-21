// SPDX-License-Identifier: AGPL-3.0-only
// 情绪周期、主线、梯队、轮动、成分、异动边缘（wire/cn/cycle.ts）的参数与出行：真实的日线存档（cycle-tables.ts）与模拟行情
// （dev/sim-ashare-cycle.ts）各给一个引擎，参数的默认值、过滤条件的拆法、列名在这里只写一遍，两边的表长得一样。

import type {
  AshareEdgeRow,
  AshareLadderDirection,
  AshareLadderRow,
  AshareMainlineFilter,
  AshareMainlineKind,
  AshareMainlineLeader,
  AshareMainlineRow,
  AshareMemberStock,
  AsharePhaseDay,
  AsharePhaseSegment,
  AshareRotationRow,
} from '@katanaview/data-engine'
import { CN_CYCLE_DATASETS } from '@katanaview/market/wire/cn/cycle'
import type { DatasetDefinition, DatasetRow } from '@katanaview/market/wire/dataset'
import { WireError } from '@katanaview/market/wire/protocol'

/** 八张表的参数合在一起（各表认哪几个见 wire/cn/cycle.ts）。 */
export type CycleInput = {
  date?: string
  days?: number
  kind?: AshareMainlineKind
  direction?: AshareLadderDirection
  board?: string
  minMembers?: number
  maxMembers?: number
  blacklist?: string
}

type Answer<T> = readonly T[] | Promise<readonly T[]>

/** 看某一天的八张表（data-engine 的 cycle.rs）。 */
export type CycleEngine = {
  marketPhase(days: number): Answer<AsharePhaseDay>
  phaseSegments(days: number, filter: AshareMainlineFilter): Answer<AsharePhaseSegment>
  limitLadder(direction: AshareLadderDirection): Answer<AshareLadderRow>
  abnormalEdge(): Answer<AshareEdgeRow>
  mainline(kind: AshareMainlineKind, filter: AshareMainlineFilter): Answer<AshareMainlineRow>
  mainlineLeaders(days: number, kind: AshareMainlineKind, filter: AshareMainlineFilter): Answer<AshareMainlineLeader>
  boardRotation(days: number, kind: AshareMainlineKind): Answer<AshareRotationRow>
  boardMembers(board: string): Answer<AshareMemberStock>
}

export const isCycleDataset = (dataset: string): boolean =>
  CN_CYCLE_DATASETS.some((definition) => definition.id === dataset)

/** 数据集的定义与校验过的参数；没有这个数据集、参数不对抛 WireError。 */
export function cycleInput(
  dataset: string,
  params: Record<string, unknown>,
): { definition: DatasetDefinition; input: CycleInput } {
  const definition = CN_CYCLE_DATASETS.find((item) => item.id === dataset)
  if (!definition) throw new WireError('not_found', `没有数据集 ${dataset}`)
  const parsed = definition.params.safeParse(params)
  if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
  return { definition, input: parsed.data as CycleInput }
}

/** 这张表往回看几个交易日（不写用标准定义里的默认）；只看当天的是 1。 */
export function cycleDays(dataset: string, input: CycleInput): number {
  switch (dataset) {
    case 'cn.marketPhase':
      return input.days ?? 60
    case 'cn.phaseSegments':
      return input.days ?? 120
    case 'cn.mainlineLeaders':
      return input.days ?? 20
    case 'cn.boardRankRotation':
      return input.days ?? 12
    default:
      return 1
  }
}

const filterOf = ({ minMembers, maxMembers, blacklist }: CycleInput): AshareMainlineFilter => ({
  ...(minMembers === undefined ? {} : { minMembers }),
  ...(maxMembers === undefined ? {} : { maxMembers }),
  ...(blacklist === undefined ? {} : { blacklist: blacklist.split(/[,，、;；\s]+/).filter(Boolean) }),
})

/** 龙头两列在表里叫 symbol、name（点一行联动它）。 */
const withLeader = <T extends Pick<AshareMainlineRow, 'leaderName'> & { leaderSymbol: string | null }>({
  leaderSymbol,
  leaderName,
  ...row
}: T) => ({ ...row, symbol: leaderSymbol, name: leaderName })

/** 一张表的行，按标准字段出：napi 把 Rust 的 None 给成没有这个键，表里缺数一律是 null。 */
export async function cycleRows(
  definition: DatasetDefinition,
  input: CycleInput,
  engine: CycleEngine,
): Promise<DatasetRow[]> {
  const days = cycleDays(definition.id, input)
  const kind = input.kind ?? 'concept'
  const filter = filterOf(input)
  const rows = await answer()
  return rows.map(
    (row) =>
      Object.fromEntries(
        definition.fields.map(({ name }) => [name, (row as Record<string, unknown>)[name] ?? null]),
      ) as DatasetRow,
  )

  async function answer(): Promise<readonly object[]> {
    switch (definition.id) {
      case 'cn.marketPhase':
        return engine.marketPhase(days)
      case 'cn.phaseSegments':
        return (await engine.phaseSegments(days, filter)).map(withLeader)
      case 'cn.limitLadder':
        return engine.limitLadder(input.direction ?? 'up')
      case 'cn.mainline':
        return (await engine.mainline(kind, filter)).map(withLeader)
      case 'cn.mainlineLeaders':
        return engine.mainlineLeaders(days, kind, filter)
      case 'cn.boardRankRotation':
        return engine.boardRotation(days, kind)
      case 'cn.themeMembers':
        return input.board ? engine.boardMembers(input.board) : []
      default:
        return engine.abnormalEdge()
    }
  }
}
