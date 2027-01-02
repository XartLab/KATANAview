// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useSyncExternalStore } from 'react'
import { dailyTracker, type DailyEntry, type DailyItem } from '../../connections/sources/daily-prepare'
import { SERVICE_PREFIX } from '../../connections/sources/service-sources'
import { sourceFor } from '../../connections/sources/sources'
import { isDailyMarket, summarizeDaily, type DailySummary } from './daily-scope'

// 自选里的缺日 K 按需补齐（TSP W19）：列表里的品种交给页面共用的 tracker（connections/daily-prepare.ts）问一遍、缺的补一次。
// 只补这张列表里的品种（「只补所选标的」），而且只管 A 股（daily-scope.ts）；没连数据源时不问（问了也只能说「待配置」）。
// 行上只标能对这一只做点什么的（补齐中、待数据）；「待配置」是数据源的事、同一个源的每一行都一样，只在表下面汇总一句（TSP 是整表一个按钮，
// 我们行上标可操作的、表下汇总全部），免得模拟行情、自接数据源的列表每行都挂一个标签。

export type DailyView = {
  /** 这只要不要在行上标：齐了、在问、待配置、服务没有本地仓库时是 null。 */
  of(ref: string): DailyEntry | null
  retry(refs: string | readonly string[]): void
  /** 表下面的汇总：补齐中、待数据（缺、没数据、失败）、待配置各有哪几只。 */
  summary(refs: readonly string[]): DailySummary
}

/** 品种的来源：本机服务里的数据源给它的来源 id，浏览器直连的数据源是 null（服务补不了，算「待配置」）。 */
const itemOf = (ref: string, connections: readonly string[]): DailyItem => {
  const id = sourceFor(ref, connections)?.id ?? ''
  return { instrument: ref, source: id.startsWith(SERVICE_PREFIX) ? id.slice(SERVICE_PREFIX.length) : null }
}

export function useDailyPrepare(refs: readonly string[], connections: readonly string[], on: boolean): DailyView {
  useSyncExternalStore(dailyTracker.subscribe, dailyTracker.version)
  const key = on
    ? refs
        .filter(isDailyMarket)
        .map((ref) => `${ref}=${itemOf(ref, connections).source ?? ''}`)
        .join('\n')
    : ''
  useEffect(() => {
    if (!key) return
    dailyTracker.ensure(
      key.split('\n').map((line) => {
        const [instrument, source] = line.split('=')
        return { instrument, source: source || null }
      }),
    )
  }, [key])
  const shown = (ref: string): DailyEntry | null => {
    if (!on || dailyTracker.warehouse() === 'none') return null
    const entry = dailyTracker.get(ref)
    return !entry || entry.state === 'ready' || entry.state === 'checking' ? null : entry
  }
  return {
    of(ref) {
      const entry = isDailyMarket(ref) ? shown(ref) : null
      return entry?.state === 'unsupported' ? null : entry
    },
    retry: (refs) => {
      const list = typeof refs === 'string' ? [refs] : refs
      dailyTracker.retry(list.map((ref) => itemOf(ref, connections)))
    },
    summary: (refs) => summarizeDaily(refs, shown),
  }
}
