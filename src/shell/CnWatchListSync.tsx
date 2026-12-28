// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { useEffect, useState } from 'react'
import { cnWatchClient } from '../connections/service/cn-watch-rules'
import {
  createdRuleIds,
  draftFromRule,
  staleWatchlistRules,
  watchlistSymbols,
} from '../panels/cn-watch-rules/cn-watch-model'
import type { ConsoleController } from '../workspace/store'

/** 本机服务晚连上也能跟上：这么久对一次（起步值）。 */
const SYNC_MS = 30_000

type Lists = Parameters<typeof staleWatchlistRules>[1]

/** 分组的名字与 A 股成员：变了算用户改过。 */
const signature = (list: Lists[number]) => `${list.name}|${watchlistSymbols(list.items).join()}`

/**
 * 把自选范围规则存的成员改成分组现在的样子；分组删了的不动。别的浏览器也可能有同一个分组 id（默认分组就是），成员却不同：
 * 只推这次会话里改过的分组（touched），或本浏览器建的规则（created）；后者不拿没改过的空分组去清规则。
 */
export async function syncCnWatchLists(
  lists: Lists,
  mine: { touched: ReadonlySet<string>; created: ReadonlySet<string> },
  client: Pick<typeof cnWatchClient, 'view' | 'update'> = cnWatchClient,
) {
  const view = await client.view()
  for (const rule of view ? staleWatchlistRules(view.rules, lists) : []) {
    if (rule.kind === 'sector' || rule.scope.type !== 'watchlist') continue
    if (mine.touched.has(rule.scope.id) || (mine.created.has(rule.id) && rule.scope.symbols.length > 0))
      await client.update(rule.id, draftFromRule(rule))
  }
}

/**
 * 自选范围的 A 股异动规则跟着自选走：自选存在页面这一边、服务看不到，所以应用开着就同步分组的成员，不靠规则面板开着。
 */
export function CnWatchListSync({ controller }: { controller: ConsoleController }) {
  const lists = useSelector(controller.store, (s) => s.prefs.watchlists)
  const [atStart] = useState(() => new Map(lists.map((list) => [list.id, signature(list)])))
  const [touched] = useState(() => new Set<string>())
  useEffect(() => {
    for (const list of lists) if (atStart.get(list.id) !== signature(list)) touched.add(list.id)
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const sync = async () => {
      await syncCnWatchLists(lists, { touched, created: createdRuleIds() })
      if (!stopped) timer = setTimeout(() => void sync(), SYNC_MS)
    }
    void sync()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [lists, atStart, touched])
  return null
}
