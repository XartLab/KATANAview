// SPDX-License-Identifier: AGPL-3.0-only
import { memo, useState, useEffect, useLayoutEffect, type ContextType } from 'react'
import { useLingui } from '@lingui/react/macro'
import type { ConsoleController } from '../../workspace/store'
import { useTodayReadings } from '../../panels/ledger-tables/use-today'
import { useNewsFeed } from '../../panels/news/use-news-feed'
import { feedParamsOf, filtersOf } from '../../panels/news/news-model'
import { useServiceConnection } from '../connections/LocalServiceStatus'
import { useHandover } from './use-handover'
import type { ConnectionSummary } from '../../connections/connect/connection-summary'
import { todayTasks } from './today-tasks'
import type { TodayTasksContext } from '../../panels/kit/today-view'
import type { TodayReadings } from '../../panels/ledger-tables/today-readings'

export type TodayValue = { readings: TodayReadings; tasks: ContextType<typeof TodayTasksContext> }
const params = feedParamsOf(filtersOf({}), null)

// 只算读数，算完交给 TodayScope；自己不包着画布，挂上、卸下都不会重建面板。
function Readings({
  controller,
  connections,
  publish,
  openPending,
}: {
  controller: ConsoleController
  connections: ConnectionSummary['rows']
  publish: (today: TodayValue | null) => void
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
  useLayoutEffect(() =>
    publish({
      readings: { ...readings, feed: feed.status === 'ready' ? { ...feed, incomplete } : feed },
      tasks: { handover: result.handover, ready: result.ready, items, connected, openPending },
    }),
  )
  useLayoutEffect(() => () => publish(null), [publish])
  return null
}
// TodayScope 收到读数会重画：参数没变就别跟着再算一遍，不然停不下来
export const TodayProvider = memo(Readings)
