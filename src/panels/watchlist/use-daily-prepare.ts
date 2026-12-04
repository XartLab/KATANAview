// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useSyncExternalStore } from 'react'
import { dailyTracker, type DailyEntry, type DailyItem } from '../../connections/daily-prepare'
import { SERVICE_PREFIX } from '../../connections/service-sources'
import { sourceFor } from '../../connections/sources'

// 自选里的缺日 K 按需补齐（TSP W19）：列表里的品种交给页面共用的 tracker（connections/daily-prepare.ts）问一遍、缺的补一次。
// 只补这张列表里的品种（「只补所选标的」）；没连数据源时不问（问了也只能说「待配置」）。

export type DailyView = {
  /** 这只要不要在行上标：齐了、在问、服务没有本地仓库时是 null。 */
  of(ref: string): DailyEntry | null
  retry(ref: string): void
}

/** 品种的来源：本机服务里的数据源给它的来源 id，浏览器直连的数据源是 null（服务补不了，算「待配置」）。 */
const itemOf = (ref: string, connections: readonly string[]): DailyItem => {
  const id = sourceFor(ref, connections)?.id ?? ''
  return { instrument: ref, source: id.startsWith(SERVICE_PREFIX) ? id.slice(SERVICE_PREFIX.length) : null }
}

export function useDailyPrepare(refs: readonly string[], connections: readonly string[], on: boolean): DailyView {
  useSyncExternalStore(dailyTracker.subscribe, dailyTracker.version)
  const key = on ? refs.map((ref) => `${ref}=${itemOf(ref, connections).source ?? ''}`).join('\n') : ''
  useEffect(() => {
    if (!key) return
    dailyTracker.ensure(
      key.split('\n').map((line) => {
        const [instrument, source] = line.split('=')
        return { instrument, source: source || null }
      }),
    )
  }, [key])
  return {
    of(ref) {
      if (!on || dailyTracker.warehouse() === 'none') return null
      const entry = dailyTracker.get(ref)
      return !entry || entry.state === 'ready' || entry.state === 'checking' ? null : entry
    },
    retry: (ref) => dailyTracker.retry(itemOf(ref, connections)),
  }
}
