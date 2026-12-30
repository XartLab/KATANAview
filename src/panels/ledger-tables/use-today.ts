// SPDX-License-Identifier: AGPL-3.0-only
import { useContext, useMemo, useState } from 'react'
import { bookRisk } from './position-book'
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
import { UNKNOWN_OWNER } from './attribution'
import { TodayContext, type TodayFeed, type TodayReadings } from './today-readings'
import './today.css'

export const sourceName = (source: AccountSource) => translateText(SOURCE_NAMES[source])
const noNews: readonly NewsRow[] = []
const NOT_READ: TodayReadings = {
  data: {
    accounts: [],
    owners: new Map(),
    orders: [],
    intentStrategy: new Map(),
    funding: [],
    trades: [],
    owner: () => UNKNOWN_OWNER,
    rows: [],
  },
  window: { start: 0, yesterday: 0, includes: () => false },
  now: 0,
  views: new Map(),
  riskOf: () => null,
  lotOf: () => null,
  story: null,
  selectStory: () => {},
  positions: [],
  specs: new Map(),
  leaves: [],
  news: noNews,
  feed: { status: 'loading' },
  issue: null,
}
export function useTodayReadings(feed: TodayFeed) {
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
    specs: book.specs,
    leaves,
    news,
    issue,
    riskOf,
    lotOf: book.lotOf,
    story,
    selectStory,
  }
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
  const current = readings ?? { ...NOT_READ, issue: t`正在读取台账` }
  const { data, window, positions, leaves, specs, news } = current
  const view = useMemo(
    () => todayView(data, window, positions, leaves, specs, news, dim, selected),
    [data, window, positions, leaves, specs, news, dim, selected],
  )
  return { ...current, ...view, host, style: todayStyle(ctx) }
}
