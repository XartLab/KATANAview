// SPDX-License-Identifier: AGPL-3.0-only
import { SentimentGauge, type SentimentStats } from '@katana-ui/react/cn'
import { useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { cnLabelsFor } from './cn-labels'

// A 股件的画法（#2194）：KatanaUI 的 A 股件包（SentimentGauge）。目录的 schema 与取数在 cn-catalog.tsx，这里只管把取到的值交给件、把文案按界面语言传进去。

/** 情绪温度：分数、口径一句话（调用方写，如「规则评分 · 未历史校准」）与今昨对比（给了才画）。 */
export function SentimentView({
  score,
  reason,
  basis,
  today,
  yesterday,
}: {
  score: number | null
  reason?: string
  basis?: ReactNode
  today?: SentimentStats
  yesterday?: SentimentStats
}) {
  const { i18n } = useLingui()
  return (
    <SentimentGauge
      score={score}
      reason={reason}
      basis={basis}
      today={today}
      yesterday={yesterday}
      labels={cnLabelsFor(i18n.locale).sentiment}
    />
  )
}
