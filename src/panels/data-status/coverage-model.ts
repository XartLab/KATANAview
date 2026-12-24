// SPDX-License-Identifier: AGPL-3.0-only
import type {
  FinancialCheck,
  FinancialPeriod,
  FinancialPeriodState,
  LagCheck,
  StaleState,
  TableCheck,
} from '../../connections/sources/data-health'
import type { HealthTone } from './data-health-model'

// 「数据 › 体检」的覆盖与停更（#2859）的纯逻辑：几组的语气、财务各期先列哪些、存档缺的日子怎么分、画像的几格是数还是一句话。
// 文案由组件按 Lingui 写，这里只给结构。语气同 #2787：状态语义色，不用涨红跌绿；不算问题的灰着单列。

/** 停更算问题（warn：数据还在，只是没跟上）；停牌、退市整理、来源也停在这天灰着。 */
export const staleTone = (state: StaleState): HealthTone => (state === 'stale' ? 'warn' : 'neutral')

/** 财务各期的语气：缺 danger、逾期披露 warn、其余灰。 */
export const PERIOD_TONE: Readonly<Record<FinancialPeriodState, HealthTone>> = {
  missing: 'danger',
  late: 'warn',
  'not-due': 'neutral',
  'pre-listing': 'neutral',
  present: 'neutral',
}

/** 财务各期先列的次序：缺、逾期、未到截止、上市前；齐全的收起来（数多，一只老票一百多期）。同一类里新的在前。 */
const PERIOD_ORDER: readonly FinancialPeriodState[] = ['missing', 'late', 'not-due', 'pre-listing', 'present']

export function orderPeriods(periods: readonly FinancialPeriod[]): {
  flagged: FinancialPeriod[]
  present: FinancialPeriod[]
} {
  const sorted = [...periods].sort(
    (a, b) => PERIOD_ORDER.indexOf(a.state) - PERIOD_ORDER.indexOf(b.state) || b.periodEnd.localeCompare(a.periodEnd),
  )
  return {
    flagged: sorted.filter((period) => period.state !== 'present'),
    present: sorted.filter((period) => period.state === 'present'),
  }
}

/**
 * 存档表的语气：停更、缺几天都是 warn（本机这份没存全，跟「停更」同一类：数据在上游、该我们补，不是坏数据）；齐的灰。
 * 这一节只用三种：warn（没跟上、逾期披露）、danger（财务缺期）、灰（不算问题）；原来「只缺几天」用 info（蓝），
 * 跟这一节别的状态不是一套（#3027 评审）。补不回来的日子也是 warn，摘要里另写「N 天上游已不留」。
 */
export const tableTone = (table: Pick<TableCheck, 'stale' | 'missing'>): HealthTone =>
  table.stale || table.missing.length > 0 ? 'warn' : 'neutral'

/** 缺的日子分两种：还能补的（上游保留期里）与补不回来的。 */
export function splitMissing(missing: TableCheck['missing']): { recoverable: string[]; lost: string[] } {
  return {
    recoverable: missing.filter((day) => day.recoverable).map((day) => day.date),
    lost: missing.filter((day) => !day.recoverable).map((day) => day.date),
  }
}

/** 一串日子最多先列几天，其余写「另有 N 天」（不悄悄截断）。30：上游保留期约 30 个自然日，一屏列得下保留期里的交易日；显示取舍，待定（#2388）。 */
export const DAY_CHIPS = 30

/** 画像格里「滞后」是一个数还是一句话：没查（没选品种）、查了是几天、来源没有、查不了。 */
export type LagCell =
  | { kind: 'unchecked' }
  | { kind: 'days'; behind: number }
  | { kind: 'source-none' }
  | { kind: 'unavailable' }

export function lagCell(lag: LagCheck | null): LagCell {
  if (lag === null) return { kind: 'unchecked' }
  if (lag.state === 'checked')
    return lag.sourceLatest === null ? { kind: 'source-none' } : { kind: 'days', behind: lag.behind }
  return { kind: 'unavailable' }
}

/** 画像格里「财务缺期」：没查、几期、来源没有、不适用、查不了。 */
export type FinancialCell =
  | { kind: 'unchecked' }
  | { kind: 'count'; missing: number; late: number; notDue: number }
  | { kind: 'source-none' }
  | { kind: 'not-stock' }
  | { kind: 'unavailable' }

export function financialCell(check: FinancialCheck | null): FinancialCell {
  if (check === null) return { kind: 'unchecked' }
  switch (check.state) {
    case 'checked': {
      const { counts } = check.scan
      return { kind: 'count', missing: counts.missing, late: counts.late, notDue: counts['not-due'] }
    }
    case 'empty':
      return { kind: 'source-none' }
    case 'not-stock':
      return { kind: 'not-stock' }
    default:
      return { kind: 'unavailable' }
  }
}
