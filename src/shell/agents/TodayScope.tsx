// SPDX-License-Identifier: AGPL-3.0-only
import { lazy, Suspense, useState, type ComponentProps, type ContextType, type ReactNode } from 'react'
import { TodayTasksContext } from '../../panels/kit/today-view'
import { TodayContext, type TodayReadings } from '../../panels/ledger-tables/today-readings'

const TodayProvider = lazy(() => import('./TodayProvider').then((module) => ({ default: module.TodayProvider })))
export type TodayValue = { readings: TodayReadings; tasks: ContextType<typeof TodayTasksContext> }

/**
 * 「今天」的读数给画布里的面板用。画布的父级一直是这一个：工作区里加上或去掉「今天」只换 today，
 * 不会让整块画布卸载重建（别的面板里没保存的草稿会丢）。
 */
export function TodayScope({
  today,
  children,
}: {
  today: (Omit<ComponentProps<typeof TodayProvider>, 'publish'> & { workspaceId: string }) | null
  children: ReactNode
}) {
  const [value, publish] = useState<TodayValue | null>(null)
  return (
    <TodayContext value={value?.readings ?? null}>
      <TodayTasksContext value={value?.tasks ?? null}>
        <Suspense fallback={null}>
          {today && (
            <TodayProvider
              key={today.workspaceId}
              connections={today.connections}
              controller={today.controller}
              openPending={today.openPending}
              publish={publish}
            />
          )}
        </Suspense>
        {children}
      </TodayTasksContext>
    </TodayContext>
  )
}
