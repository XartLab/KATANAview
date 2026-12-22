// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { OutcomeStatus } from '../../connections/sources/data-status'

/**
 * 一次取数的结果写成一句话，按界面语言拼（服务只回 result / rows / reason，不回成句的文字）。
 * 同命令行 `describeOutcome` 的四种结果；`reason` 是上游的原文，照原样放进去。
 */
export function useOutcomeText(): (outcome: OutcomeStatus) => string {
  const { t } = useLingui()
  return (outcome) => {
    switch (outcome.result) {
      case 'rows': {
        const rows = outcome.rows ?? 0
        return t`拿到 ${rows} 行`
      }
      case 'confirmed-no-data':
        return t`确认无数据（交易日历上这段没有交易）`
      case 'source-returned-empty':
        return t`源返回空（日历上该有数据，没记覆盖）`
      case 'failed': {
        const reason = outcome.reason ?? t`原因没记`
        return t`请求失败：${reason}`
      }
    }
  }
}
