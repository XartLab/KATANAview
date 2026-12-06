// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { ChevronRight } from 'lucide-react'
import type { BriefEntry } from '../../../analysis/brief/book'
import type { OpenTable } from '../../../analysis/functions'
import { briefToolName } from '../../../analysis/tools'
import { formatDate, formatMonthDayMinute } from '../../../time/format'
import type { DisplayZone } from '../../../time/zone-core'
import { useDisplayZone } from '../../../time/use-display-zone'
import { reportSubject, stateName } from './report-text'
import { ReportView } from './ReportView'

// 稿的列表（#2770，TSP K15 的历史报告）：一行写交易日、收稿时刻、（报告库里）品种与类型、状态、关注方向；点一行就地展开全文（手风琴，
// 窄格里也放得下），再点收起。次序由调用方排好（交易日新的在前）。关注方向写全，不截（不变量「不悄悄截断」）。

export function ReportList({
  entries,
  open,
  onOpen,
  label,
  subject,
  openTable,
  onRewrite,
}: {
  entries: readonly BriefEntry[]
  open: string | null
  onOpen: (id: string | null) => void
  label: string
  /** 行上写品种与类型（跨品种的报告库）；一只票自己的历史不写。 */
  subject?: boolean
  openTable?: OpenTable
  onRewrite?: (entry: BriefEntry, focus: string | null) => void
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  return (
    <ul className="kc-rp-list" aria-label={label}>
      {entries.map((entry) => {
        const expanded = entry.id === open
        return (
          <li key={entry.id} data-entry={entry.id} data-state={entry.state}>
            <button
              type="button"
              className="kc-rp-row"
              aria-expanded={expanded}
              onClick={() => onOpen(expanded ? null : entry.id)}
            >
              <ChevronRight className="kc-rp-chevron" aria-hidden="true" />
              <span className="kc-rp-row-date">{entry.tradeDate}</span>
              <span className="kc-rp-row-at">{t`${receivedText(entry, zone)} 收稿`}</span>
              {subject && <span className="kc-rp-row-subject">{reportSubject(entry)}</span>}
              {subject && <span className="kc-rp-tag">{briefToolName(entry.module)}</span>}
              <span className={`kc-rp-tag is-${entry.state}`}>{stateName(entry.state)}</span>
              {/* 展开以后全文里有关注方向，行上不再写一遍（不变量「同一个数一屏只出现一次」）。 */}
              {entry.focus && !expanded && <span className="kc-rp-row-focus">{t`关注：${entry.focus}`}</span>}
            </button>
            {expanded && (
              <ReportView
                entry={entry}
                openTable={openTable}
                onRewrite={onRewrite && ((focus) => onRewrite(entry, focus))}
              />
            )}
          </li>
        )
      })}
    </ul>
  )
}

/** 收稿时刻：跟交易日是同一天只写时分（行首已经写了日子），别的写月日时分。 */
const receivedText = (entry: BriefEntry, zone: DisplayZone): string => {
  const full = formatMonthDayMinute(entry.receivedAt, zone)
  return formatDate(entry.receivedAt, zone) === entry.tradeDate ? full.slice(6) : full
}
