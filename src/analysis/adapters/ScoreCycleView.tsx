// SPDX-License-Identifier: AGPL-3.0-only
import { SentimentCycle, type SentimentDay, type SentimentMetric, type SentimentStage } from '@katana-ui/react/blocks'
import { useLingui } from '@lingui/react/macro'
import { renderProblem, type Problem } from '../../i18n/problem'

// 分数周期（市场环境的主图，#2643）：KatanaUI 的 SentimentCycle 块（大号读数加昨日差、0 到 100 的仪表、带阈值线的走势、阶段色带、联动十字线的分项小线图）。
// 目录的 schema 与取数在 cn-catalog.tsx，这里只把行交给件、把件要的几句文案按界面语言传进去。fill：放在看板格子里撑满高度。

export type ScoreCycleThreshold = { value: number; label?: string; tone?: SentimentStage['tone'] }

export function ScoreCycleView({
  title,
  scoreName,
  days,
  stages,
  metrics,
  thresholds,
  reason,
}: {
  title: string
  scoreName: string
  days: readonly SentimentDay[]
  stages: readonly SentimentStage[]
  metrics: readonly SentimentMetric[]
  thresholds: readonly ScoreCycleThreshold[]
  /** 取不到数时的原因（来自取数函数）：整块写空态、原因写在下面。 */
  reason?: string | Problem | null
}) {
  const { t, i18n } = useLingui()
  const why = reason ? (typeof reason === 'string' ? reason : renderProblem(reason, i18n)) : undefined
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
        gauge: scoreName,
        trend: t`近 ${days.length} 个交易日`,
        band: t`阶段`,
        metrics: t`分项`,
        current: t`当前`,
        empty: t`还没有数`,
      }}
    />
  )
}
