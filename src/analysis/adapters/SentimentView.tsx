// SPDX-License-Identifier: AGPL-3.0-only
import { SentimentGauge, type SentimentStats } from '@katana-ui/react/cn'
import { useLingui } from '@lingui/react/macro'
import type { CSSProperties, ReactNode } from 'react'
import { StaleNote } from '../../ui/StaleNote'
import type { Stale } from '../format'
import { emotionBandColumns, emotionLevelNames } from '../emotion-levels'
import type { MoodLack } from '../mood-lack'
import { cnLabelsFor } from './cn-labels'

// A 股件的画法（#2194）：KatanaUI 的 A 股件包（SentimentGauge）。目录的 schema 与取数在 cn-catalog.tsx，这里只管把取到的值交给件、把文案按界面语言传进去。

/** 没有情绪分时写的几个字。 */
export function useMoodLackWord(): (lack: MoodLack) => string {
  const { t } = useLingui()
  return ({ kind }) => (kind === 'loading' ? t`取数中` : kind === 'past' ? t`往日没有` : t`行情没取到`)
}

/**
 * 情绪温度：分数、档位、口径一句话（调用方写，如「规则评分 · 未历史校准」）与今昨对比（给了才画）。
 *
 * 档位跟数据的 emotionLabel 走（#3115）：件自带「冰点…高潮」五档、每档 20 分，不收档位与切点。这里先在适配层改：
 * 档名换成 emotion-levels.ts 那一套；色带与档名一行的列宽按出厂切点（CSS 变量 --kc-sentiment-band）；当前档的高亮与头上的档名
 * 按 level 画（analysis.css 的 .kc-an-sentiment，件自己按 20 分算的那份藏起来）。KatanaUI 的件收 levels / edges / level 之后删掉这层。
 */
export function SentimentView({
  score,
  reason,
  level,
  basis,
  today,
  yesterday,
  stale,
  lack = null,
}: {
  score: number | null
  reason?: string
  /** 档位号 0 到 4（弱势…强势），emotion-levels.ts 的 emotionLevelIndex 给；null 写「—」。 */
  level: number | null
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
  const base = cnLabelsFor(i18n.locale).sentiment
  const names = emotionLevelNames()
  const name = level === null ? '—' : names[level]!
  const style = {
    '--kc-sentiment-band': emotionBandColumns(),
    '--kc-sentiment-level': JSON.stringify(name),
  } as CSSProperties
  return (
    <div className="kc-an-sentiment" data-level={level ?? undefined} style={style}>
      <SentimentGauge
        score={score}
        reason={reason ?? (lack?.detail || undefined)}
        basis={basis}
        today={today}
        yesterday={yesterday}
        labels={{
          ...base,
          scoreCaption: lack ? `${base.scoreCaption} · ${word(lack)}` : base.scoreCaption,
          levels: names,
          scoreAria: (text) => base.scoreAria(text, name),
        }}
      />
      {stale && <StaleNote className="is-inline kc-an-pulse-stale" at={stale.at} reason={stale.reason} />}
    </div>
  )
}
