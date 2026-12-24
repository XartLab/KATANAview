// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type {
  FinancialPeriod,
  FinancialPeriodState,
  LagCheck,
  ReportKind,
  StaleIssue,
  StaleState,
} from '../../connections/sources/data-health'

// 覆盖与停更（#2859）的文字：服务只回状态码与日子，界面按语言拼成句子。判据原文照 #2859 评论写定的口径
// （停更的 N = 1 出自 TSP tools.py _symbol_coverage，提交 636be1b）。

export type CoverageText = {
  /** sourceEmpty：问过来源、来源这一段回了空（只对 source-same 有用）。 */
  staleState: (state: StaleState, sourceEmpty?: boolean) => string
  staleSummary: (issue: StaleIssue, sourceEmpty?: boolean) => string
  reportKind: (kind: ReportKind) => string
  periodState: (state: FinancialPeriodState) => string
  periodSummary: (period: FinancialPeriod, listedOn: string | null) => string
  lagSummary: (lag: LagCheck) => string
}

export function useCoverageText(): CoverageText {
  const { t } = useLingui()
  const staleState = (state: StaleState, sourceEmpty = false) =>
    state === 'stale'
      ? t`停更`
      : state === 'delisting'
        ? t`退市整理期`
        : state === 'halted'
          ? t`停牌中`
          : sourceEmpty
            ? t`来源没有这一段`
            : t`来源也停在这天`
  const staleSummary = (issue: StaleIssue, sourceEmpty = false) =>
    issue.state === 'stale'
      ? t`停在 ${issue.latest}，落后 ${issue.behind} 个交易日`
      : issue.state === 'delisting'
        ? t`简称带退市标识，停在 ${issue.latest}，落后 ${issue.behind} 个交易日`
        : issue.state === 'halted'
          ? t`最后一根是停牌行，停在 ${issue.latest}，落后 ${issue.behind} 个交易日`
          : sourceEmpty
            ? t`来源从 ${issue.latest} 起回了空（多半停牌或退市）`
            : t`来源最新也是 ${issue.latest}（多半停牌或退市）`
  const reportKind = (kind: ReportKind) =>
    kind === 'q1' ? t`一季报` : kind === 'h1' ? t`半年报` : kind === 'q3' ? t`三季报` : t`年报`
  const periodState = (state: FinancialPeriodState) =>
    state === 'missing'
      ? t`缺`
      : state === 'late'
        ? t`逾期披露`
        : state === 'not-due'
          ? t`未到截止日`
          : state === 'pre-listing'
            ? t`上市前`
            : t`齐`
  const periodSummary = (period: FinancialPeriod, listedOn: string | null) => {
    const { due, announceDate } = period
    switch (period.state) {
      case 'missing':
        return t`截止 ${due} 已过，来源没有这一期`
      case 'late':
        return t`${announceDate ?? '—'} 才公告，晚于截止 ${due}`
      case 'not-due':
        return t`截止 ${due}，还没到`
      case 'pre-listing':
        return t`上市（${listedOn ?? '—'}）前的报告期，在招股书里，不是定期报告`
      case 'present':
        return announceDate === null ? t`有（公告日来源没给）` : t`${announceDate} 公告`
    }
  }
  const lagSummary = (lag: LagCheck) => {
    switch (lag.state) {
      case 'checked':
        if (lag.sourceLatest === null) return t`来源这一段回了空：${lag.from} 起没有已定版的日 K，不当成跟上了`
        return lag.behind > 0
          ? t`本机停在 ${lag.local}，来源到 ${lag.sourceLatest}，落后 ${lag.behind} 个交易日`
          : t`跟上了来源（来源最新 ${lag.sourceLatest}）`
      case 'no-daily':
        return t`本机没有这个品种的日 K，没法比`
      case 'no-source':
        return lag.source === null ? t`这个序列没记来源，没法问` : t`来源 ${lag.source} 现在没连上，没法问`
      case 'failed':
        return t`来源 ${lag.source} 取不到：${lag.reason}`
    }
  }
  return { staleState, staleSummary, reportKind, periodState, periodSummary, lagSummary }
}
