// SPDX-License-Identifier: AGPL-3.0-only
import type { HealthIssue, HealthIssueKind, HealthRefetchReply } from '../../connections/sources/data-health'

// 「数据 › 体检」的纯逻辑（#2787）：几类问题怎么排、什么语气、哪些能勾、批量重取的进度怎么数、「在图上看」摆哪一段。
// 文案由组件按 Lingui 写，这里只给结构。

/** 分组的次序：坏数据在前，停牌最后（停牌不是坏数据，灰着单列）。 */
export const KIND_ORDER: readonly HealthIssueKind[] = ['bad-row', 'snapshot', 'minute-gap', 'halted']

/** 语气走状态语义色（不用涨红跌绿）：坏行 danger、盘中快照 warn、分钟缺口 info、停牌 neutral（灰）。 */
export type HealthTone = 'danger' | 'warn' | 'info' | 'neutral'
export const KIND_TONE: Readonly<Record<HealthIssueKind, HealthTone>> = {
  'bad-row': 'danger',
  snapshot: 'warn',
  'minute-gap': 'info',
  halted: 'neutral',
}

/** 停牌不能重取（不是坏数据，服务也拒），别的都能勾。 */
export const canRefetch = (issue: Pick<HealthIssue, 'kind'>) => issue.kind !== 'halted'

/** 一组一次先画几条，「再显示」一次加几条：一组最多两千条（服务的上限），一口气画完要几千个勾选框。100 是显示取舍，没有实测，待定（#2388）。 */
export const PAGE_ROWS = 100

/** 批量重取的一条：排队、在取、取完（服务回的结果，或没取成的原因码）。 */
export type BatchState = { state: 'queued' } | { state: 'running' } | { state: 'done'; reply: HealthRefetchReply }
export type BatchItem = { issue: HealthIssue; status: BatchState }

/** 结果归成四档给进度条和小结用：好了、还是这样、没取到（源回空、取不到）、没取（服务拒了或停下了）。 */
export type BatchOutcome = 'fixed' | 'still' | 'missed' | 'refused'

export function outcomeOf(reply: HealthRefetchReply): BatchOutcome {
  if (!reply.ok) return 'refused'
  if (reply.value.result === 'fixed') return 'fixed'
  if (reply.value.result === 'still') return 'still'
  return 'missed'
}

export type BatchTally = { total: number; done: number } & Record<BatchOutcome, number>

export function tallyOf(items: readonly BatchItem[]): BatchTally {
  const tally: BatchTally = { total: items.length, done: 0, fixed: 0, still: 0, missed: 0, refused: 0 }
  for (const item of items)
    if (item.status.state === 'done') {
      tally.done++
      tally[outcomeOf(item.status.reply)]++
    }
  return tally
}

/** 勾选只留这一次体检里还在、还能重取的。 */
export function keepSelected(selected: ReadonlySet<string>, issues: readonly HealthIssue[]): Set<string> {
  const present = new Set(issues.filter(canRefetch).map((issue) => issue.id))
  return new Set([...selected].filter((id) => present.has(id)))
}

const DAY_MS = 86_400_000

/**
 * 「在图上看」摆的一段（毫秒，含头尾）：那一天的 A 股交易时段（北京 09:30–15:00 = UTC 01:30–07:00，同一个 UTC 日）。
 * 图表自己前后留上下文（chart/go-to-date.ts 的 focusWindow），日线图上就是那一根加前后几根。
 */
export function dayRange(date: string): { from: number; to: number } {
  const start = Date.parse(`${date}T00:00:00Z`)
  return { from: start + 90 * 60_000, to: Math.min(start + 7 * 3_600_000, start + DAY_MS - 1) }
}

/** 原始行的五格。 */
export type Field = 'open' | 'high' | 'low' | 'close' | 'volume'
export const FIELDS: readonly Field[] = ['open', 'high', 'low', 'close', 'volume']

/** 命中的判据落在哪几格：一眼看出是哪个数坏了。零价负价标出所有不大于 0 的价。 */
export function badFields(issue: Pick<HealthIssue, 'hits' | 'row'>): Set<Field> {
  const out = new Set<Field>()
  const row = issue.row
  for (const { check } of issue.hits ?? []) {
    if (check === 'high-below' || check === 'high-invalid') out.add('high')
    else if (check === 'low-above' || check === 'low-invalid') out.add('low')
    else if (check === 'open-invalid') out.add('open')
    else if (check === 'close-invalid') out.add('close')
    else if (check === 'volume-invalid') out.add('volume')
    else if (check === 'non-positive-price' && row)
      for (const field of ['open', 'high', 'low', 'close'] as const) if (!(row[field] > 0)) out.add(field)
  }
  return out
}
