// SPDX-License-Identifier: AGPL-3.0-only
import { SentimentGauge, type SentimentStats } from '@katana-ui/react/cn'
import { useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { StaleNote } from '../../ui/StaleNote'
import type { Stale } from '../format'
import type { MoodLack } from '../mood-lack'
import { cnLabelsFor } from './cn-labels'

// A 股件的画法（#2194）：KatanaUI 的 A 股件包（SentimentGauge）。目录的 schema 与取数在 cn-catalog.tsx，这里只管把取到的值交给件、把文案按界面语言传进去。

/** 没有情绪分时写的几个字。 */
export function useMoodLackWord(): (lack: MoodLack) => string {
  const { t } = useLingui()
  return ({ kind }) => (kind === 'loading' ? t`取数中` : kind === 'past' ? t`往日没有` : t`行情没取到`)
}

/** 情绪温度：分数、口径一句话（调用方写，如「规则评分 · 未历史校准」）与今昨对比（给了才画）。 */
export function SentimentView({
  score,
  reason,
  basis,
  today,
  yesterday,
  stale,
  lack = null,
}: {
  score: number | null
  reason?: string
  basis?: ReactNode
  today?: SentimentStats
  yesterday?: SentimentStats
  /** 分数取自停住的表（决策记录 0037）：照最后一次的分数画，下面写停在什么时候、为什么。 */
  stale?: Stale
  /** 没有分数是因为还在取、往日没有还是没取到：写在分数的名字后面。 */
  lack?: MoodLack | null
}) {
  const { i18n } = useLingui()
  const word = useMoodLackWord()
  const labels = cnLabelsFor(i18n.locale).sentiment
  const gauge = (
    <SentimentGauge
      score={score}
      reason={reason ?? (lack?.detail || undefined)}
      basis={basis}
      today={today}
      yesterday={yesterday}
      labels={lack ? { ...labels, scoreCaption: `${labels.scoreCaption} · ${word(lack)}` } : labels}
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
