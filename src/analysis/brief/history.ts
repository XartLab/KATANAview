// SPDX-License-Identifier: AGPL-3.0-only
import type { BriefEntry, CheckEntry } from './book'
import type { BriefModule } from './doc'

// 稿件格的「历史」（#3014，TSP R03）：一个模块存过的稿按 A 股交易日一天一行，交易日倒序（最近的在上）。
// 只读：从稿件库的 entries / checks 算，不另起存储。纯函数。
// 一天里看哪一份：跟格子同一个规矩（BriefBody）——草稿优先，没有草稿看已接受的那一版，都没有看最后收的那份（退回的）。

/** 历史里一天的状态：草稿（还没处理）、已接受、已退回。 */
export type DayState = 'draft' | 'accepted' | 'rejected'

export type BriefDay = {
  /** 交易日（北京时间，YYYY-MM-DD）。 */
  date: string
  state: DayState
  /**
   * 早报、复盘总结：这一天接受过几版（没接受过是 0）；
   * 明日验证：这一天写下的条件还剩几条（草稿与已接受，不算退回的）。
   */
  count: number
  /** 那份稿写稿时的关注方向；没填是 null。 */
  focus: string | null
}

const latest = (items: readonly BriefEntry[]): BriefEntry | undefined =>
  items.reduce<BriefEntry | undefined>(
    (last, item) => (!last || item.receivedAt >= last.receivedAt ? item : last),
    undefined,
  )

/** 一天的几份稿里格子显示的那一份：草稿、已接受、最后收的。 */
export function shownOf(items: readonly BriefEntry[]): BriefEntry | undefined {
  return (
    items.find((entry) => entry.state === 'draft') ?? items.find((entry) => entry.state === 'accepted') ?? latest(items)
  )
}

const stateOf = (entry: BriefEntry): DayState =>
  entry.state === 'draft' ? 'draft' : entry.state === 'rejected' ? 'rejected' : 'accepted'

const byDateDesc = (a: BriefDay, b: BriefDay) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)

/** 关注方向：显示的那份有就用它的，没有用这一天最后一份带方向的。 */
function focusOf(items: readonly BriefEntry[], shown: BriefEntry | undefined): string | null {
  if (shown?.focus) return shown.focus
  return latest(items.filter((entry) => entry.focus))?.focus ?? null
}

function groupByDate<T>(items: readonly T[], dateOf: (item: T) => string): Map<string, T[]> {
  const days = new Map<string, T[]>()
  for (const item of items) {
    const date = dateOf(item)
    days.set(date, [...(days.get(date) ?? []), item])
  }
  return days
}

/** 早报或复盘总结存过的稿，一天一行。 */
export function briefHistory(entries: readonly BriefEntry[], module: Exclude<BriefModule, 'nextDay'>): BriefDay[] {
  const days = groupByDate(
    entries.filter((entry) => entry.module === module),
    (entry) => entry.tradeDate,
  )
  return [...days]
    .map(([date, items]): BriefDay => {
      const shown = shownOf(items)!
      return {
        date,
        state: stateOf(shown),
        count: Math.max(0, ...items.map((entry) => entry.version ?? 0)),
        focus: focusOf(items, shown),
      }
    })
    .sort(byDateDesc)
}

/**
 * 明日验证写过条件的日子（写条件的那天），一天一行：有没处理的草稿算草稿，有接受的算已接受，全退回了算已退回。
 * 手写的条件没有对应的稿，照样算进那一天；Agent 交了稿、条件却一条都没收（全没显示）的那天也列，状态照那份稿。
 * 关注方向取那天 Agent 交的稿。
 */
export function nextDayHistory(entries: readonly BriefEntry[], checks: readonly CheckEntry[]): BriefDay[] {
  const papers = groupByDate(
    entries.filter((entry) => entry.module === 'nextDay'),
    (entry) => entry.tradeDate,
  )
  const written = groupByDate(checks, (check) => check.writtenOn)
  return [...new Set([...written.keys(), ...papers.keys()])]
    .map((date): BriefDay => {
      const items = written.get(date) ?? []
      const kept = items.filter((check) => check.state !== 'rejected')
      const paper = papers.get(date) ?? []
      const shown = shownOf(paper)
      return {
        date,
        state: kept.some((check) => check.state === 'draft')
          ? 'draft'
          : kept.length > 0
            ? 'accepted'
            : items.length > 0 || !shown
              ? 'rejected'
              : stateOf(shown),
        count: kept.length,
        focus: focusOf(paper, undefined),
      }
    })
    .sort(byDateDesc)
}
