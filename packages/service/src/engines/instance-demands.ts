// SPDX-License-Identifier: AGPL-3.0-only
// 启动时要求的限额（单笔名义、持仓名义、回撤线）：发启动指令之前写进额度存档，认出实例以后记到它名下（instance-budgets.ts 存）。
// 之后每一帧都拿它跟引擎实报的、跟服务在看的回撤线比，松了就不让跑。这里只有形状、读回和比较。

import { z } from 'zod'
import { compareDecimal, type InstanceBudget } from '@katanaview/market/wire/engine-budget'
import {
  ENGINE_CAP_FIELDS,
  type EngineCapField,
  type EngineInstance,
  type EngineLimitGap,
} from '@katanaview/market/wire/engine'
import { launchRecordSchema, type LaunchRecord } from '@katanaview/market/wire/engine-launch'

const amount = z
  .string()
  .regex(/^\d+(\.\d+)?$/)
  .nullable()
/** null：启动时没要求这一项，不拿它拦。 */
const demandSchema = z.object({ maxNotional: amount, maxPositionNotional: amount, drawdownStop: amount })
/** 启动时的回测凭据；null 是没有（不是从回测启动的、早先的存档）。读不懂也当没有：它不参与拦截，不能连累限额读不出来。 */
const launch = launchRecordSchema.nullable().catch(null)
const startSchema = z.object({
  name: z.string(),
  catalogId: z.string(),
  instrument: z.string().nullable(),
  /** 发指令时引擎里已有的实例，不会是这次挂上的。 */
  known: z.array(z.string()),
  demand: demandSchema,
  launch,
})
const rowSchema = z.object({
  id: z.string(),
  demand: demandSchema,
  /** 人确认过、还没看到引擎照做的放宽：引擎报出这个数才算，在那之前按原来的要求。 */
  proposed: z.object({ maxNotional: amount.optional(), maxPositionNotional: amount.optional() }),
  launch,
  /** 看到过它停掉。停了的实例只能删，同编号再跑起来就是重建的。 */
  ended: z.boolean().optional().catch(undefined),
})

export type LimitDemand = z.output<typeof demandSchema>
export type StartRow = z.output<typeof startSchema>
export type DemandRow = z.output<typeof rowSchema>

const read = <T>(schema: z.ZodType<T>, value: unknown): T[] | null => {
  const parsed = z.array(schema).safeParse(value ?? [])
  return parsed.success ? parsed.data : null
}
/** 早先的存档没有这两段，读成空；形状不对是 null。 */
export const startRowsOf = (value: unknown): StartRow[] | null => read(startSchema, value)
export type CapChange = DemandRow['proposed']
export const demandRowsOf = (value: unknown): DemandRow[] | null => read(rowSchema, value)

/** 这个实例是不是那次启动挂上的（引擎给的编号是 <策略类>-<实例名>）。 */
export const isStartOf = (start: StartRow, instance: EngineInstance): boolean =>
  !start.known.includes(instance.id) &&
  (instance.id === start.name || instance.id.endsWith(`-${start.name}`)) &&
  instance.catalogId === start.catalogId &&
  (start.instrument === null || instance.symbols.includes(start.instrument))

/** 凭据说的是不是这个实例：策略和品种都要对上。 */
export const isLaunchOf = (launch: LaunchRecord, instance: EngineInstance): boolean =>
  instance.catalogId === launch.strategyId && instance.symbols.includes(launch.instrument)

/** a 比 b 松：null 是不限。 */
export const isLooser = (a: string | null, b: string | null): boolean =>
  b !== null && (a === null || compareDecimal(a, b) > 0)

/** 引擎已经照人确认过的放宽做了的项，要求换成新的数；没有变化就还是原来那条。 */
export function acceptProposed(row: DemandRow, own: Record<EngineCapField, string | null> | undefined): DemandRow {
  const done = ENGINE_CAP_FIELDS.filter((field) => {
    const wanted = row.proposed[field]
    return own && wanted !== undefined && !isLooser(own[field], wanted) && !isLooser(wanted, own[field])
  })
  if (done.length === 0) return row
  const proposed = { ...row.proposed }
  const demand = { ...row.demand }
  for (const field of done) {
    demand[field] = proposed[field] ?? null
    delete proposed[field]
  }
  return { ...row, demand, proposed }
}

/** 眼下的比要求的松在哪几项：缺着或更大都算。 */
export function demandGaps(
  demand: LimitDemand,
  own: Record<EngineCapField, string | null> | undefined,
  budget: InstanceBudget | null,
): EngineLimitGap[] {
  const rows = [
    ...ENGINE_CAP_FIELDS.map((field) => ({ field, actual: own?.[field] ?? null })),
    { field: 'drawdownStop' as const, actual: budget?.drawdownStop ?? null },
  ]
  return rows.flatMap(({ field, actual }) => {
    const required = demand[field]
    return required !== null && isLooser(actual, required) ? [{ field, required, actual }] : []
  })
}
