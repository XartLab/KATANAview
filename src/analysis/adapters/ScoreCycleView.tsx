// SPDX-License-Identifier: AGPL-3.0-only
import { SentimentCycle, type SentimentDay, type SentimentMetric, type SentimentStage } from '@katana-ui/react/blocks'
import { useLingui } from '@lingui/react/macro'
import { renderProblem, type Problem } from '../../i18n/problem'
import { scoreBand } from './score-band'

// 分数周期（市场环境的主图，#2643）：KatanaUI 的 SentimentCycle 块（大号读数加昨日差、0 到 100 的仪表、带阈值线的走势、阶段色带、联动十字线的分项小线图）。
// 目录的 schema 与取数在 cn-catalog.tsx，这里只把行交给件、把件要的几句文案按界面语言传进去。fill：放在看板格子里撑满高度。

export type ScoreCycleThreshold = { value: number; label?: string; tone?: SentimentStage['tone']; band?: string }

export function ScoreCycleView({
  title,
  scoreName,
  days,
  stages,
  metrics,
  thresholds,
  floorBand,
  reason,
}: {
  title: string
  scoreName: string
  days: readonly SentimentDay[]
  stages: readonly SentimentStage[]
  metrics: readonly SentimentMetric[]
  thresholds: readonly ScoreCycleThreshold[]
  /** 分数低于最低一条线时的档名（阈值线带 band 时，仪表上写今天在哪一档，不重复读数名）。 */
  floorBand?: string
  /** 取不到数时的原因（来自取数函数）：整块写空态、原因写在下面。 */
  reason?: string | Problem | null
}) {
  const { t, i18n } = useLingui()
  const why = reason ? (typeof reason === 'string' ? reason : renderProblem(reason, i18n)) : undefined
  // 仪表名写今天在哪一档（「强势 · 70 以上」）：大号读数上已经写了读数名，仪表再写一遍是同屏重复（#2644 浏览器走查）。
  const band = scoreBand(days.at(-1)?.score ?? Number.NaN, thresholds, floorBand)
  const gauge = !band
    ? scoreName
    : band.from === null
      ? t`${band.name} · ${band.to} 以下`
      : band.to === null
        ? t`${band.name} · ${band.from} 以上`
        : t`${band.name} · ${band.from} 到 ${band.to}`
  return (
    <SentimentCycle
      fill
      className="kc-an-fill"
      days={days}
      stages={stages}
      metrics={metrics}
      thresholds={thresholds.map((item, index) => ({
        kind: 'point' as const,
        key: `t${index}`,
        value: item.value,
        label: item.label,
        tone: item.tone,
      }))}
      emptyText={why ? t`没有数` : undefined}
      emptyDescription={why}
      labels={{
        title,
        score: scoreName,
        gauge,
        trend: t`近 ${days.length} 个交易日`,
        band: t`阶段`,
        metrics: t`分项`,
        current: t`当前`,
        empty: t`还没有数`,
      }}
    />
  )
}
