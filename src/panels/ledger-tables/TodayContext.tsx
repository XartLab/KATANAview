// SPDX-License-Identifier: AGPL-3.0-only
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react'
import { bookRisk, type RiskOf } from './position-book'
import { useSelector } from '@tanstack/react-store'
import { t } from '@lingui/core/macro'
import { bookLeaves, SOURCE_NAMES, type AccountSource } from '@katanaview/ledger'
import { translateText } from '../../i18n/translate-message'
import { zonedClock } from '../../time/clock'
import { useDisplayZone } from '../../time/use-display-zone'
import { usePanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { tableAppearance } from '../kit/table/table-appearance'
import type { NewsRow } from '../kit/news/news-data'
import { useLedgerRead, useLedgerState } from './use-ledger'
import { usePositionBookInput } from './use-book-input'
import { useRiskViews } from './use-risk-views'
import { readToday, todayView, todayWindow, type Dimension } from './today-model'
import './today.css'
import type { TodayData, TodayWindow } from './today-model'
import type { BookLeaf, PositionRow } from '@katanaview/ledger'
import type { RiskViews } from './use-risk-views'

export const sourceName = (source: AccountSource) => translateText(SOURCE_NAMES[source])
type Feed =
  | { status: 'ready'; rows: readonly NewsRow[] }
  | { status: 'no-provider' | 'loading' }
  | { status: 'error'; reason: string }
type Readings = {
  data: TodayData
  window: TodayWindow
  now: number
  views: RiskViews['views']
  riskOf: RiskOf
  story: string | null
  selectStory: (key: string | null) => void
  positions: readonly PositionRow[]
  leaves: readonly BookLeaf[]
  news: readonly NewsRow[]
  feed: Feed
  issue: string | null
}
const noNews: readonly NewsRow[] = []
function useReadings(feed: Feed) {
  const data = useLedgerRead(readToday)
  const status = useLedgerState()
  const book = usePositionBookInput()
  const leaves = useMemo(() => bookLeaves(book), [book])
  const riskOf = useMemo(() => bookRisk(book, book.margins), [book])
  const [story, selectStory] = useState<string | null>(null)
  const { views, now } = useRiskViews()
  const zone = useDisplayZone()
  const window = todayWindow(now, zonedClock(zone))
  const news = feed.status === 'ready' ? feed.rows : noNews
  const issue =
    status === 'loading'
      ? t`正在读取台账`
      : status === 'locked' || status === 'unavailable'
        ? t`台账暂时不可用，无法核对成交和持仓`
        : null
  return {
    data,
    window,
    now,
    views,
    positions: book.positions,
    leaves,
    news,
    feed,
    issue,
    riskOf,
    story,
    selectStory,
  }
}
export const TodayContext = createContext<Readings | null>(null)
export function TodayReadings({ children, feed }: { children: ReactNode; feed: Feed }) {
  const readings = useReadings(feed)
  return <TodayContext value={readings}>{children}</TodayContext>
}
export function todayStyle(ctx: PanelContext) {
  const { rowHeight, fontSize } = tableAppearance(ctx.settings ?? {})
  return { '--today-size': `${fontSize}px`, '--today-row': `${rowHeight}px` } as React.CSSProperties
}
export function useToday(ctx: PanelContext) {
  const host = usePanelHost()
  const readings = useContext(TodayContext)
  const group = ctx.instance.group
  const focus = useSelector(
    host.store,
    (s) =>
      s.workspace.workspaces
        .find((w) => w.id === ctx.workspaceId)
        ?.layout.panes.flatMap((p) => p.widgets)
        .find(
          (w) =>
            w.kind === 'journal' &&
            w.config.settings.todayView &&
            (group === null ? w.id === ctx.instance.id : w.group === group),
        )?.config.settings.todayFocus,
  )
  const [dimension, ...parts] = typeof focus === 'string' ? focus.split('|') : []
  const dim: Dimension = dimension === 'instrument' || dimension === 'venue' ? dimension : 'strategy'
  const selected = parts.join('|')
  if (!readings) throw new Error('Missing TodayReadings')
  const { data, window, positions, leaves, news } = readings
  const view = useMemo(
    () => todayView(data, window, positions, leaves, news, dim, selected),
    [data, window, positions, leaves, news, dim, selected],
  )
  return { ...readings, ...view, host, style: todayStyle(ctx) }
}
export function TodayEmpty({ reason, label, action }: { reason: string; label: string; action: () => void }) {
  return (
    <div className="kc-today-empty">
      <span>{reason}</span>
      <button type="button" onClick={action}>
        {label}
      </button>
    </div>
  )
}
