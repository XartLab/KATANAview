// SPDX-License-Identifier: AGPL-3.0-only
import { useState, useEffect, type ReactNode } from 'react'
import { useLingui } from '@lingui/react/macro'
import type { ConsoleController } from '../../workspace/store'
import { useTodayReadings, TodayContext } from '../../panels/ledger-tables/TodayContext'
import { TodayTasksContext } from '../../panels/kit/today-view'
import { useNewsFeed } from '../../panels/news/use-news-feed'
import { feedParamsOf, filtersOf } from '../../panels/news/news-model'
import { useServiceConnection } from '../connections/LocalServiceStatus'
import { useHandover } from './use-handover'
import type { ConnectionSummary } from '../../connections/connect/connection-summary'
import { todayTasks } from './today-tasks'
const params = feedParamsOf(filtersOf({}), null)

export default function TodayProvider({
  controller,
  connections,
  children,
  openPending,
}: {
  controller: ConsoleController
  connections: ConnectionSummary['rows']
  children: ReactNode
  openPending: () => void
}) {
  const connected = useServiceConnection().status === 'connected'
  const feed = useNewsFeed(params)
  const { t } = useLingui()
  const readings = useTodayReadings(feed)
  const beforeToday = feed.status === 'ready' && (feed.rows.at(-1)?.time ?? Infinity) < readings.window.start
  const more = feed.status === 'ready' && !beforeToday && feed.more && !feed.capped
  useEffect(() => {
    if (more && feed.paging === 'idle') feed.loadMore()
  }, [feed, more])
  const incomplete =
    feed.status !== 'ready'
      ? undefined
      : more && typeof feed.paging === 'object'
        ? feed.paging.error
        : more
          ? t`正在读取消息`
          : feed.gap || (!beforeToday && feed.capped)
            ? t`今天的消息未读全`
            : undefined
  const [opened] = useState(Date.now)
  const result = useHandover(controller, connected, opened, true)
  const items = todayTasks(
    result,
    connected,
    connections,
    readings.data.accounts,
    readings.views,
    readings.leaves,
    controller.store.state.prefs.connections,
  )
  return (
    <TodayContext value={{ ...readings, feed: feed.status === 'ready' ? { ...feed, incomplete } : feed }}>
      <TodayTasksContext value={{ handover: result.handover, ready: result.ready, items, connected, openPending }}>
        {children}
      </TodayTasksContext>
    </TodayContext>
  )
}
