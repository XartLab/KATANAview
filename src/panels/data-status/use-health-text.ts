// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type {
  DailyCheck,
  HaltReason,
  HealthIssue,
  HealthIssueKind,
  HealthRefetchReply,
} from '../../connections/sources/data-health'

// 「数据 › 体检」的文字（#2787）：服务只回判据 id、停牌的样子、结果码，界面按语言拼成句子。
// 判据原文照 tick-stock-panel daily_validation.py（ef7a9c9）的中文判据名，「非交易日」是我们按 A 股交易日历加的。

export type HealthText = {
  kindName: (kind: HealthIssueKind) => string
  check: (check: DailyCheck) => string
  halt: (reason: HaltReason) => string
  /** 一条问题在行里的一句话摘要。 */
  summary: (issue: HealthIssue) => string
  /** 重取一条的结果。 */
  result: (reply: HealthRefetchReply) => string
}

export function useHealthText(): HealthText {
  const { t } = useLingui()
  const kindName = (kind: HealthIssueKind) =>
    kind === 'bad-row' ? t`坏行` : kind === 'snapshot' ? t`盘中快照残留` : kind === 'minute-gap' ? t`分钟缺口` : t`停牌`
  const check = (id: DailyCheck): string => {
    switch (id) {
      case 'symbol-missing':
        return t`股票代码缺失`
      case 'date-invalid':
        return t`日期缺失或非法`
      case 'volume-invalid':
        return t`成交量缺失、非有限或为负`
      case 'open-invalid':
        return t`开盘价缺失或非有限`
      case 'high-invalid':
        return t`最高价缺失或非有限`
      case 'low-invalid':
        return t`最低价缺失或非有限`
      case 'close-invalid':
        return t`收盘价缺失或非有限`
      case 'non-positive-price':
        return t`非停牌日开高低收存在零价或负价`
      case 'high-below':
        return t`最高价小于开盘价、收盘价或最低价`
      case 'low-above':
        return t`最低价大于开盘价、收盘价或最高价`
      case 'date-mismatch':
        return t`日期与所属的那一天不符`
      case 'amount-invalid':
        return t`成交额非有限或为负`
      case 'non-trading-day':
        return t`这一天不是 A 股交易日（按交易所休市日历）`
    }
  }
  const halt = (reason: HaltReason): string => {
    switch (reason) {
      case 'zero-price':
        return t`停牌零价：成交量 0，开高低都是 0`
      case 'flat-no-volume':
        return t`零量平价：成交量 0，开高低收相等（数据源停牌日给昨收）`
      case 'zero-activity':
        return t`分钟整日零成交，同日日 K 也没有成交`
      case 'snapshot-residue':
        return t`收盘前写入的零成交行（停牌残留）`
    }
  }
  const summary = (issue: HealthIssue): string => {
    if (issue.kind === 'minute-gap' && issue.minute) {
      const { actual, expected, missing } = issue.minute
      return t`${actual} / ${expected} 根，缺 ${missing} 根`
    }
    if (issue.kind === 'snapshot') return t`收盘前写入，可能是盘中的价格与半天的量`
    if (issue.kind === 'halted' && issue.halt) return halt(issue.halt)
    const hits = issue.hits ?? []
    const first = hits[0]
    if (!first) return ''
    const more = hits.length - 1
    return more > 0 ? t`${check(first.check)}，另有 ${more} 条判据` : check(first.check)
  }
  const result = (reply: HealthRefetchReply): string => {
    if (!reply.ok)
      switch (reply.error) {
        case 'no_issue':
          return t`已经不报了（别处重取过或数据已变），没去取`
        case 'no_source':
          return t`原来的来源现在没连上，取不了`
        case 'read_only':
          return t`仓库只读（别的进程持有写入锁），取不了`
        case 'busy':
          return t`这一天正在重取`
        case 'offline':
          return t`没连上本机服务`
        case 'stopped':
          return t`停下了，没取`
        default:
          return t`没取成（${reply.error}）`
      }
    const value = reply.value
    switch (value.result) {
      case 'fixed':
        return t`好了：重取 ${value.rows} 行，体检不再报`
      case 'still':
        return t`源给的还是这样（重取 ${value.rows} 行）`
      case 'empty':
        return t`源回了空，没有改动`
      case 'failed':
        return t`取不到：${value.reason}`
    }
  }
  return { kindName, check, halt, summary, result }
}
