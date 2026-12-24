// SPDX-License-Identifier: AGPL-3.0-only
import { SentimentGauge, type SentimentStats } from '@katana-ui/react/cn'
import { useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { StaleNote } from '../../ui/StaleNote'
import type { Stale } from '../format'
import { cnLabelsFor } from './cn-labels'

// A 股件的画法（#2194）：KatanaUI 的 A 股件包（SentimentGauge）。目录的 schema 与取数在 cn-catalog.tsx，这里只管把取到的值交给件、把文案按界面语言传进去。

/** 情绪温度：分数、口径一句话（调用方写，如「规则评分 · 未历史校准」）与今昨对比（给了才画）。 */
export function SentimentView({
  score,
  reason,
  basis,
  today,
  yesterday,
  stale,
}: {
  score: number | null
  reason?: string
  basis?: ReactNode
  today?: SentimentStats
  yesterday?: SentimentStats
  /** 分数取自停住的表（决策记录 0037）：照最后一次的分数画，下面写停在什么时候、为什么。 */
  stale?: Stale
}) {
  const { i18n } = useLingui()
  const gauge = (
    <SentimentGauge
      score={score}
      reason={reason}
      basis={basis}
      today={today}
      yesterday={yesterday}
      labels={cnLabelsFor(i18n.locale).sentiment}
    />
  )
  if (!stale) return gauge
  return (
    <>
      {gauge}
      <StaleNote className="is-inline kc-an-pulse-stale" at={stale.at} reason={stale.reason} />
    </>
  )
}
