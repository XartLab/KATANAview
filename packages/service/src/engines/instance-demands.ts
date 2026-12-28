// SPDX-License-Identifier: AGPL-3.0-only
// 启动时要求的限额（单笔名义、持仓名义、回撤线）：发启动指令之前写进额度存档，认出实例以后记到它名下（instance-records.ts 存）。
// 之后每一帧都拿它跟引擎实报的、跟服务在看的回撤线比，松了就不让跑。这里只有形状、读回和比较。

import { z } from 'zod'
import { compareDecimal } from '@katanaview/market/wire/engine-amount'
import {
  ENGINE_LIMIT_FIELDS,
  ENGINE_TEXT_MAX,
  type EngineLimitField,
  type EngineOwnLimits,
  type EngineInstance,
  type EngineLimitGap,
} from '@katanaview/market/wire/engine'
import { launchRecordSchema, type LaunchRecord } from '@katanaview/market/wire/engine-launch'

const amount = z
  .string()
  .regex(/^\d+(\.\d+)?$/)
  .nullable()
/** null：启动时没要求这一项，不拿它拦。 */
const exit = z.string().max(ENGINE_TEXT_MAX).nullable().optional()
const exits = {
  maxConsecutiveLosses: exit,
  lossPauseMinutes: exit,
  maxHoldMinutes: exit,
  takeProfitSteps: exit,
  volumeTop: exit,
}
/** 出场设置早先的存档没有，读成没要求。 */
const demandSchema = z.object({ maxNotional: amount, maxPositionNotional: amount, drawdownStop: amount, ...exits })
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
  proposed: z.object({
    maxNotional: amount.optional(),
    maxPositionNotional: amount.optional(),
    drawdownStop: amount.optional(),
    ...exits,
  }),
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

/**
 * 这一项上 a 比要求的 b 松：null 是不限。同 k-atana live_limits.loosened：暂停分钟数越小越松，
 * 分批止盈和成交额名次只要不一样就算松，别的越大越松。
 */
export function isLooser(field: EngineLimitField, a: string | null, b: string | null): boolean {
  if (b === null) return false
  if (a === null) return true
  if (field === 'takeProfitSteps' || field === 'volumeTop') return a !== b
  const order = compareDecimal(a, b)
  return field === 'lossPauseMinutes' ? order < 0 : order > 0
}

/** 引擎已经照人确认过的放宽做了的项，要求换成新的数；没有变化就还是原来那条。 */
export function acceptProposed(row: DemandRow, own: EngineOwnLimits | undefined): DemandRow {
  const done = ENGINE_LIMIT_FIELDS.filter((field) => {
    const wanted = row.proposed[field]
    const actual = own?.[field] ?? null
    return own && wanted !== undefined && !isLooser(field, actual, wanted) && !isLooser(field, wanted, actual)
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
export function demandGaps(demand: LimitDemand, own: EngineOwnLimits | undefined): EngineLimitGap[] {
  return ENGINE_LIMIT_FIELDS.flatMap((field) => {
    const actual = own?.[field] ?? null
    const required = demand[field] ?? null
    return required !== null && isLooser(field, actual, required) ? [{ field, required, actual }] : []
  })
}
