// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useId, type ReactNode } from 'react'
import { Button } from '../../ui/Button'
import type { HealthTone } from './data-health-model'

// 覆盖与停更（#2859）清单里的一条：样子照体检的问题行（HealthIssueRow，同一套 kc-health-* 样式），只是没有勾选（这几项不能重取：
// 停更、滞后要按数据集页的「重新取」补，财务、存档由来源与服务的定时任务补，体检只读，决策记录 0046）。
// 一行：品种或数据集、日子、类别小签、一句话摘要、「在图上看」；点开是判据原文与原始行。
// 通用的「可展开的问题行」：本该在 KatanaUI，这一轮先放应用里，PR 里列在「应搬到 KatanaUI 的件」。

export function CoverageRow({
  id,
  tone,
  expanded,
  onToggle,
  lead,
  date,
  badge,
  summary,
  onShow,
  children,
}: {
  id: string
  tone: HealthTone
  expanded: boolean
  onToggle: () => void
  /** 打头的一两格（品种与简称，或数据集名）。 */
  lead: ReactNode
  date: string | null
  badge: string
  summary: string
  /** 给了就有「在图上看」。 */
  onShow?: () => void
  /** 点开后的内容：判据原文、原始行。 */
  children: ReactNode
}) {
  const { t } = useLingui()
  const detailId = useId()
  return (
    <li className="kc-health-issue" data-issue={id} data-tone={tone} data-expanded={expanded || undefined}>
      <div className="kc-health-line">
        <span className="kc-health-check" />
        <Button
          variant="ghost"
          className="kc-health-toggle"
          aria-expanded={expanded}
          aria-controls={detailId}
          onClick={onToggle}
        >
          <span className="kc-health-chevron" aria-hidden="true" />
          {lead}
          {date !== null && <span className="kc-health-date">{date}</span>}
          <span className="kc-health-schema">{badge}</span>
          <span className="kc-health-summary" title={summary}>
            {summary}
          </span>
        </Button>
        {onShow && (
          <Button size="sm" variant="link" onClick={onShow}>
            {t`在图上看`}
          </Button>
        )}
      </div>
      {expanded && (
        <div className="kc-health-detail" id={detailId}>
          {children}
        </div>
      )}
    </li>
  )
}

/**
 * 原始行：一排键值（上面字段名、下面值），每格 14ch、数字右对齐，跟上面日 K 体检的原始行表一样宽、列对得上。
 * 用 dl 不用 table：窄格里一排放不下时整格折到下一排，不横着截掉（第二轮截图 420px 里表格右边被截、英文「来源没有」折成三行）。
 * 缺的直接写原因（如「来源没有这一期」），不写 0 也不只写「—」。
 */
export function RawTable({
  caption,
  cells,
}: {
  caption: string
  cells: readonly { key: string; label: string; value: string; missing?: string }[]
}) {
  const captionId = useId()
  return (
    <div className="kc-coverage-raw" role="group" aria-labelledby={captionId}>
      <h5 id={captionId}>{caption}</h5>
      <dl>
        {cells.map((cell) => (
          <div key={cell.key} data-field={cell.key} data-missing={cell.missing ? '' : undefined}>
            <dt>{cell.label}</dt>
            <dd>{cell.missing ?? cell.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

/** 判据原文：一个小标题加几条。 */
export function Criteria({ title, items }: { title: string; items: readonly ReactNode[] }) {
  return (
    <div className="kc-health-why">
      <h5>{title}</h5>
      <ul>
        {items.map((item, index) => (
          <li key={index}>{item}</li>
        ))}
      </ul>
    </div>
  )
}
