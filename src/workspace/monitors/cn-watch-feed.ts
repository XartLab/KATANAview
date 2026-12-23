// SPDX-License-Identifier: AGPL-3.0-only
import { inboxClient, SOURCE_CN_WATCH, type InboxEntry, type InboxPage } from '../../connections/agent/inbox'

// A 股异动的「新来了几条」（#3048）：异动由本机服务认出来写进收件箱（packages/service/src/watch/cn-watch.ts），页面原来只在看板的
// 「监控通知」格与收件箱面板里拉着看，没有「来了一条就报」的口子。语音播报要这个口子，照告警镜像（alerts-mirror.ts 的 onFired）的看法：
// 拉收件箱的 cn-watch 来源，按条目 id 去重；第一次拉到的旧条目只记下、不报（打开页面不补念以前的事）。
// 只在播报开着时拉（follow-voice.ts 起停），关着不多一个轮询。

/** 多久拉一次：服务 30 秒才认一轮异动（cn-watch.ts 的 CN_WATCH_INTERVAL_MS），看板那格是 5 秒（use-monitor-feed.ts 的 POLL_MS），照它。 */
export const CN_FEED_POLL_MS = 5_000
/** 一次取多少条：两次之间新来的不会有这么多（30 秒一轮，一轮几十条已是极端行情）；多出的只念到这么多条。 */
const LIMIT = 50

export type CnWatchFeedDeps = {
  list?: (options: { limit: number; source: string }) => Promise<InboxPage | null>
  setTimer?: (run: () => void, ms: number) => unknown
  clearTimer?: (timer: unknown) => void
}

/** 开始拉；新条目（带结构化要点的）按时间从旧到新交给 onNew。返回停止函数。 */
export function followCnWatchFeed(onNew: (entries: readonly InboxEntry[]) => void, deps: CnWatchFeedDeps = {}) {
  const list = deps.list ?? ((options) => inboxClient.list(options))
  const setTimer = deps.setTimer ?? ((run, ms) => setTimeout(run, ms))
  const clearTimer = deps.clearTimer ?? ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>))
  let seen: Set<string> | null = null
  let stopped = false
  let timer: unknown
  const poll = async () => {
    const page = await list({ limit: LIMIT, source: SOURCE_CN_WATCH }).catch(() => null)
    if (stopped) return
    if (page) {
      if (seen === null) seen = new Set(page.entries.map((entry) => entry.id))
      else {
        const fresh = page.entries.filter((entry) => !seen!.has(entry.id))
        for (const entry of fresh) seen.add(entry.id)
        const spoken = fresh.filter((entry) => entry.facts).sort((a, b) => a.ts - b.ts)
        if (spoken.length > 0) onNew(spoken)
      }
    }
    timer = setTimer(() => void poll(), CN_FEED_POLL_MS)
  }
  void poll()
  return () => {
    stopped = true
    clearTimer(timer)
  }
}
