// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from 'react'

// 从别处点回某一份报告（运行中心的「启动时的回测」）：记下要看哪个工作区的哪一份，回测面板照着选。
// 图可能刚切回来、还在重算，所以记着，等那份报告登上来。
let requests: ReadonlyMap<string, { runKey: string }> = new Map()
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

export function useReportRequest(workspaceId: string) {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => requests.get(workspaceId) ?? null,
    () => null,
  )
}
