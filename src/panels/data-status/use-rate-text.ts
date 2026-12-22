// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { CoolCause } from '../../connections/sources/data-status'
import type { QueueCell } from './rate-limit-model'

/** 「限速排队」的文字（#3002），按界面语言拼：冷却原因的说法、单元格的一句话（复制与导出也用它，同单元格显示的一样）。 */
export function useRateText() {
  const { t } = useLingui()
  const causeText = (cause: CoolCause): string => {
    switch (cause) {
      case 'rate_limited':
        return t`上游限频（429）`
      case 'refused':
        return t`上游拒绝（403，可能被风控）`
      case 'timeout':
        return t`超时`
      case 'network':
        return t`连不上上游`
      case 'upstream':
        return t`上游报错`
    }
  }
  const cellText = (cell: QueueCell): string => {
    switch (cell.kind) {
      case 'idle':
        return '—'
      case 'queued':
        return t`${cell.count} 条 · 约 ${cell.seconds} 秒`
      case 'cooling':
        return t`冷却 · 还 ${cell.seconds} 秒`
    }
  }
  return { causeText, cellText }
}
