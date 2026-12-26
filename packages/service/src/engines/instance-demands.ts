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

const amount = z
  .string()
  .regex(/^\d+(\.\d+)?$/)
  .nullable()
/** null：启动时没要求这一项，不拿它拦。 */
const demandSchema = z.object({ maxNotional: amount, maxPositionNotional: amount, drawdownStop: amount })
const startSchema = z.object({
  engine: z.string(),
  /** 引擎还没报账户时是 null，认出实例后补上。 */
  account: z.string().nullable(),
  name: z.string(),
  catalogId: z.string(),
  instrument: z.string().nullable(),
  /** 发指令时引擎里已有的实例，不会是这次挂上的。 */
  known: z.array(z.string()),
  demand: demandSchema,
})
const rowSchema = z.object({
  engine: z.string(),
  account: z.string().nullable(),
  id: z.string(),
  demand: demandSchema,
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
export const demandRowsOf = (value: unknown): DemandRow[] | null => read(rowSchema, value)

/** 有一边还不知道账户，就不拿账户区分。 */
export const sameAccount = (a: string | null, b: string | null): boolean => !a || !b || a === b

/** 这个实例是不是那次启动挂上的（引擎给的编号是 <策略类>-<实例名>）。 */
export const isStartOf = (start: StartRow, engine: string, instance: EngineInstance): boolean =>
  start.engine === engine &&
  sameAccount(start.account, instance.account) &&
  !start.known.includes(instance.id) &&
  (instance.id === start.name || instance.id.endsWith(`-${start.name}`)) &&
  instance.catalogId === start.catalogId &&
  (start.instrument === null || instance.symbols.includes(start.instrument))

/** a 比 b 松：null 是不限。 */
export const isLooser = (a: string | null, b: string | null): boolean =>
  b !== null && (a === null || compareDecimal(a, b) > 0)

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
