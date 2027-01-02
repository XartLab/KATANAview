// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from 'react'

// 从别处点回某一份报告（运行中心的「启动时的回测」）：记下要看哪个工作区的哪一份，回测面板照着选。
// 图可能刚切回来、还在重算，所以记着，等那份报告登上来。
let requests: ReadonlyMap<string, { runKey: string }> = new Map()
/** 每个工作区的报告现在翻到哪一份：参数地图铺的就是它，两边不会一个改这份、一个看那份。 */
let shown: ReadonlyMap<string, string> = new Map()
const listeners = new Set<() => void>()

function change(workspaceId: string, request: { runKey: string } | null) {
  const next = new Map(requests)
  if (request) next.set(workspaceId, request)
  else if (!next.delete(workspaceId)) return
  requests = next
  for (const listener of listeners) listener()
}

export const requestReport = (workspaceId: string, runKey: string) => change(workspaceId, { runKey })
/** 人在回测面板里自己选了别的。 */
export const clearReportRequest = (workspaceId: string) => change(workspaceId, null)

export function reportShown(workspaceId: string, runKey: string) {
  if (shown.get(workspaceId) === runKey) return
  shown = new Map(shown).set(workspaceId, runKey)
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const shownReportKey = (workspaceId: string) => shown.get(workspaceId)

export const useReportShown = (workspaceId: string) =>
  useSyncExternalStore(
    subscribe,
    () => shownReportKey(workspaceId),
    () => undefined,
  )

export function useReportRequest(workspaceId: string) {
  return useSyncExternalStore(
    subscribe,
    () => requests.get(workspaceId) ?? null,
    () => null,
  )
}
