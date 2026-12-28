// SPDX-License-Identifier: AGPL-3.0-only
import { LimitUpTimeline, type TimelineItem } from '@katana-ui/react/cn'
import { useLingui } from '@lingui/react/macro'
import { useRef } from 'react'
import type { Problem } from '../../i18n/problem'
import { ReasonText } from '../../ui/ReasonText'
import { useRelatedMarks } from './board-focus'
import { cnLabelsFor } from './cn-labels'
import { HoverLayer, type HoverInfo } from './HoverLayer'

// A 股件的画法（#2194）：KatanaUI 的 A 股件包（LimitUpTimeline）。目录的 schema 与取数在 cn-catalog.tsx，这里只管把取到的值交给件、把文案按界面语言传进去。

/** 涨停时间线：按封板分钟聚合的蛇形时刻轴；点个股小卡联动到这只票。 */
export function TimelineView({
  items,
  cards,
  onSelect,
  reason,
}: {
  items: readonly TimelineItem[]
  cards: ReadonlyMap<string, HoverInfo>
  onSelect?: (code: string) => void
  reason?: string | Problem | null
}) {
  const { i18n } = useLingui()
  const labels = cnLabelsFor(i18n.locale).timeline
  const root = useRef<HTMLDivElement>(null)
  useRelatedMarks(root, '[data-slot="timeline-card"][data-code]', (card) => card.dataset.code)
  if (items.length === 0)
    return <p className="kc-an-table-reason">{reason ? <ReasonText reason={reason} /> : labels.empty}</p>
  return (
    <HoverLayer cards={cards} root={root}>
      <LimitUpTimeline items={items} labels={labels} onSelect={onSelect ? (item) => onSelect(item.code) : undefined} />
    </HoverLayer>
  )
}
