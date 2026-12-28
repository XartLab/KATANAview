// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { useEffect } from 'react'
import { cnWatchClient } from '../connections/service/cn-watch-rules'
import { draftFromRule, staleWatchlistRules } from '../panels/cn-watch-rules/cn-watch-model'
import type { ConsoleController } from '../workspace/store'

/** 本机服务晚连上也能跟上：这么久对一次（起步值）。 */
const SYNC_MS = 30_000

/** 把自选范围规则存的成员改成分组现在的样子；分组删了的不动。 */
export async function syncCnWatchLists(
  lists: Parameters<typeof staleWatchlistRules>[1],
  client: Pick<typeof cnWatchClient, 'view' | 'update'> = cnWatchClient,
) {
  const view = await client.view()
  for (const rule of view ? staleWatchlistRules(view.rules, lists) : [])
    await client.update(rule.id, draftFromRule(rule))
}

/**
 * 自选范围的 A 股异动规则跟着自选走：自选存在页面这一边、服务看不到，所以应用开着就同步分组的成员，不靠规则面板开着。
 */
export function CnWatchListSync({ controller }: { controller: ConsoleController }) {
  const lists = useSelector(controller.store, (s) => s.prefs.watchlists)
  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const sync = async () => {
      await syncCnWatchLists(lists)
      if (!stopped) timer = setTimeout(() => void sync(), SYNC_MS)
    }
    void sync()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [lists])
  return null
}
