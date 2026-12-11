// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import '../i18n/i18n'

// AI 用量（#2820，决策记录 0062）：本机服务发起的大模型调用（自带对话、任务运行）先占后结的计量与按调用方的预算。账在本机服务里，这里只读写设置、读账单，
// 并把服务交来的回执与拒绝原因写成用户读得懂的话（服务不写界面文字）。接口形状见 packages/service/src/billing/route.ts 的文件头（服务的包不进前端依赖图，形状在这里自己校验）。
// 金额都是整数微美元（µUSD），价是每百万 token 的微美元。

export type Period = 'day' | 'month'
export type BudgetRow = { caller: string; period: Period; limit: number; settled: number; inFlight: number }
export type Price = {
  input: number | null
  output: number | null
  cacheRead: number | null
  cacheWrite: number | null
  cacheWrite1h: number | null
  maxOutput: number
}
export type ModelRow = {
  key: string
  source: 'builtin' | 'custom' | 'local' | 'none'
  price: Price | null
  priced: boolean
  inUse: boolean
}
export type StatementRow = {
  day: string
  caller: string
  model: string
  calls: number
  unknown: number
  unpriced: number
  rejected: number
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  cost: number
}
/** 计量停用的原因（服务给的）：files 是相关文件的路径，recoverable 为真时能「挪开坏文件、从头记」。 */
export type Unavailable = {
  reason: 'ledger' | 'settings' | 'locked' | 'write' | 'kernel'
  kind?: 'corrupt' | 'unsupported_version'
  detail: string
  files: string[]
  recoverable: boolean
}
export type Billing = {
  available: boolean
  persistent: boolean
  unavailable: Unavailable | null
  /** 账本与设置所在的目录；没有数据目录是 null。 */
  dir: string | null
  /** 对话每次调用最多输出多少 token：请求里发这个数，占用也按这个数。 */
  chatMaxOutput: number
  budgets: BudgetRow[]
  inFlight: number
  models: ModelRow[]
  statement: StatementRow[]
  callers: string[]
}

/** 一次模型调用的回执（服务挂在 assistant 消息上）。 */
/** cost 是 null：没有价，费用没算（未定价），不是 0 元。 */
export type Receipt = { input: number; output: number; cacheRead: number; cacheWrite: number; cost: number | null }

/** 服务给的拒绝原因（内核的 Denial 加 unavailable；model 是 <供应商>/<模型>）。 */
export type Denial = { model: string } & (
  | { reason: 'unknown_model' | 'unpriced' | 'unavailable' }
  | {
      reason: 'budget_exceeded'
      principal: string
      period: 'Day' | 'Month'
      limit: number
      settled: number
      in_flight: number
      requested: number
      short_by: number
    }
)

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const num = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

function parseUnavailable(value: unknown): Unavailable | null {
  if (!isRecord(value) || typeof value.reason !== 'string' || !Array.isArray(value.files)) return null
  return {
    reason: value.reason as Unavailable['reason'],
    ...(value.kind === 'corrupt' || value.kind === 'unsupported_version' ? { kind: value.kind } : {}),
    detail: typeof value.detail === 'string' ? value.detail : '',
    files: value.files.filter((file): file is string => typeof file === 'string'),
    recoverable: value.recoverable === true,
  }
}

export function parseBilling(value: unknown): Billing | null {
  if (!isRecord(value) || typeof value.available !== 'boolean') return null
  const { budgets, models, statement, callers } = value
  if (!Array.isArray(budgets) || !Array.isArray(models) || !Array.isArray(statement) || !Array.isArray(callers))
    return null
  return {
    available: value.available,
    persistent: value.persistent === true,
    unavailable: parseUnavailable(value.unavailable),
    dir: typeof value.dir === 'string' ? value.dir : null,
    chatMaxOutput: num(value.chatMaxOutput) ? value.chatMaxOutput : 16_384,
    budgets: budgets.filter(
      (row): row is BudgetRow =>
        isRecord(row) &&
        typeof row.caller === 'string' &&
        (row.period === 'day' || row.period === 'month') &&
        num(row.limit) &&
        num(row.settled) &&
        num(row.inFlight),
    ),
    inFlight: num(value.inFlight) ? value.inFlight : 0,
    models: models.filter(
      (row): row is ModelRow => isRecord(row) && typeof row.key === 'string' && typeof row.priced === 'boolean',
    ),
    statement: statement.filter(
      (row): row is StatementRow =>
        isRecord(row) && typeof row.day === 'string' && typeof row.caller === 'string' && num(row.cost),
    ),
    callers: callers.filter((caller): caller is string => typeof caller === 'string'),
  }
}

export const isDenial = (value: unknown): value is Denial =>
  isRecord(value) &&
  typeof value.model === 'string' &&
  ['unknown_model', 'unpriced', 'unavailable', 'budget_exceeded'].includes(value.reason as string)

/** 微美元写成美元：不到 1 美分写到 0.0001，往上两位小数。 */
export function usd(micro: number): string {
  const dollars = micro / 1_000_000
  return `$${dollars.toFixed(Math.abs(micro) < 10_000 && micro !== 0 ? 4 : 2)}`
}

/** 整数加千分位（token 数）。 */
export const count = (value: number) => value.toLocaleString('en-US')

/** 调用方的说法：ui 是界面，cli:<名字> 是 MCP 令牌，* 是所有人合计。 */
export function callerName(caller: string): string {
  if (caller === '*') return t`所有人合计`
  if (caller === 'ui') return t`界面`
  if (caller === 'task') return t`任务`
  return caller.startsWith('cli:') ? t`MCP 令牌 ${caller.slice(4)}` : caller
}

export const periodName = (period: Period | 'Day' | 'Month') =>
  period === 'day' || period === 'Day' ? t`每日` : t`每月`

/** 回答下面那一行小字。没有价的调用写「未定价」，不写 $0。 */
export function receiptText(receipt: Receipt): string {
  const parts = [t`输入 ${count(receipt.input)}`, t`输出 ${count(receipt.output)}`]
  if (receipt.cacheRead > 0) parts.push(t`缓存读 ${count(receipt.cacheRead)}`)
  if (receipt.cacheWrite > 0) parts.push(t`缓存写 ${count(receipt.cacheWrite)}`)
  parts.push(receipt.cost === null ? t`未定价` : usd(receipt.cost))
  return parts.join(' · ')
}

/** 设置窗口里「AI 用量」那一页的页 id（settings-pages.ts）。 */
export const AI_USAGE_PAGE = 'aiUsage'

/** 被拒时对话里那一条提示：说了什么、哪个预算、差多少（text），和一句指向「设置 › AI 用量」的话（link，界面里做成能点的）。 */
export function denialParts(denial: Denial): { text: string; link: string } {
  switch (denial.reason) {
    case 'budget_exceeded': {
      const who = callerName(denial.principal)
      const period = periodName(denial.period)
      const limit = usd(denial.limit)
      const used = usd(denial.settled)
      const flying = usd(denial.in_flight)
      const asked = usd(denial.requested)
      const short = usd(denial.short_by)
      return {
        text: t`没有调用模型：${who}的${period}预算 ${limit}，已用 ${used}、在途 ${flying}，这次最多要 ${asked}，还差 ${short}。`,
        link: t`到「设置 › AI 用量」调预算`,
      }
    }
    case 'unknown_model':
    case 'unpriced': {
      const model = denial.model
      return {
        text: t`没有调用模型：${model} 没有定价，而现在有预算管着这次调用，不知道会花多少就不放行。`,
        link: t`到「设置 › AI 用量」给它填价（本机模型填 0）`,
      }
    }
    case 'unavailable':
      return {
        text: t`没有调用模型：AI 用量的计量停了（账本或设置读不回来，或另一个服务进程占着），调用一律不发。`,
        link: t`到「设置 › AI 用量」看原因与恢复办法`,
      }
  }
}

/** 同上，连成一句纯文字（任务运行的停止原因等不能点的地方）。 */
export function denialText(denial: Denial): string {
  const { text, link } = denialParts(denial)
  return `${text} ${link}`
}
