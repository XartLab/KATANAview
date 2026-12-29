// SPDX-License-Identifier: AGPL-3.0-only
import { useState, useContext, type ReactNode } from 'react'
import type { ConsoleController } from '../../workspace/store'
import { TodayReadings, TodayContext } from '../../panels/ledger-tables/TodayContext'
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
  return (
    <TodayReadings feed={feed}>
      <Tasks
        key={String(connected)}
        connections={connections}
        connected={connected}
        controller={controller}
        openPending={openPending}
      >
        {children}
      </Tasks>
    </TodayReadings>
  )
}
function Tasks({
  controller,
  connections,
  children,
  openPending,
  connected,
}: {
  controller: ConsoleController
  connections: ConnectionSummary['rows']
  children: ReactNode
  openPending: () => void
  connected: boolean
}) {
  const [opened] = useState(Date.now)
  const result = useHandover(controller, connected, opened, true)
  const readings = useContext(TodayContext)!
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
    <TodayTasksContext value={{ handover: result.handover, ready: result.ready, items, connected, openPending }}>
      {children}
    </TodayTasksContext>
  )
}
