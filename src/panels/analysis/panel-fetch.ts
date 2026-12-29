// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { useSyncExternalStore } from 'react'
import type { FetchSummary } from '../../analysis/fetching'
import type { MenuEntry, PanelContext } from '../kit/types'

// 单放的分析面板（不是看板）的取数状况（#2720）：正文报上来，工具条上的新鲜度徽标（FreshnessTool）读它。
// 两处各在一处渲染，要共用这一份，照 board-ui.ts 的做法放在模块里按面板 id 记；它只是这次会话里的界面状态，不进面板设置（不存档、不进撤销）。

export type PanelFetch = { summary: FetchSummary | null; retry: () => void }

const states = new Map<string, PanelFetch>()
const listeners = new Set<() => void>()

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** 正文报一声；summary 是 null（正文卸载了）就撤掉。 */
export function setPanelFetch(instanceId: string, next: PanelFetch): void {
  if (next.summary === null) states.delete(instanceId)
  else states.set(instanceId, next)
  for (const listener of listeners) listener()
}

/** 不订阅，读一次（菜单打开时用）。 */
export const panelFetch = (instanceId: string): PanelFetch | null => states.get(instanceId) ?? null

export function usePanelFetch(instanceId: string): PanelFetch | null {
  return useSyncExternalStore(
    subscribe,
    () => panelFetch(instanceId),
    () => null,
  )
}

/** 有取数的才谈得上重新取；纯按行情现算的工具给 null。 */
export const reloadable = (fetch: PanelFetch | null) =>
  fetch?.summary && fetch.summary.queries.length > 0 ? { queries: fetch.summary.queries, retry: fetch.retry } : null

/** 面板窄、新鲜度徽标收起来时，⋮ 里的那一项；没有取数的工具不出。 */
export function freshnessEntries(ctx: PanelContext): MenuEntry[] {
  const fetch = reloadable(panelFetch(ctx.instance.id))
  return fetch ? [{ type: 'item', label: t`重新取数`, onSelect: fetch.retry }] : []
}
