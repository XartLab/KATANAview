// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { inboxClient, SOURCE_CN_WATCH, type InboxEntry, type InboxPage } from '../../connections/agent/inbox'
import { log } from '../../logging/log'

// A 股异动的「新来了几条」（#3048）：异动由本机服务认出来写进收件箱（packages/service/src/watch/cn-watch.ts），页面原来只在看板的
// 「监控通知」格与收件箱面板里拉着看，没有「来了一条就报」的口子。语音播报要这个口子，照告警镜像（alerts-mirror.ts 的 onFired）的看法：
// 拉收件箱的 cn-watch 来源，按条目 id 去重；第一次拉到的旧条目只记下、不报（打开页面不补念以前的事）。
// 两次之间来的比一页多时不截断（Codex 评审 #3051）：收件箱按时间倒序分页，按 hasMore / before 往回翻，翻到见过的那条为止。
// 只在播报开着时拉（follow-voice.ts 起停），关着不多一个轮询。

/** 多久拉一次：服务 30 秒才认一轮异动（cn-watch.ts 的 CN_WATCH_INTERVAL_MS），看板那格是 5 秒（use-monitor-feed.ts 的 POLL_MS），照它。 */
export const CN_FEED_POLL_MS = 5_000
/** 一页取多少条：服务一页的上限（packages/service/src/inbox/store.ts 的 MAX_LIMIT，200），页数越少越好。 */
const PAGE = 200
/**
 * 一轮最多往回翻几页，防失控（服务一直报 hasMore、或者 before 认不得时不至于一直翻）：30 页 × 200 = 6000 条。
 * 推导：服务每 30 秒认一轮，一轮里同一只股票同一类事件只出一次；全市场个股约 5400 只（待核对）加概念、行业板块几百个，
 * 「全市场同一轮都封板」是上限情形，6000 条盖得住。起步值，实际一轮多少条待测（#2400）。翻到上限还没见到旧条目时写进日志，不静默。
 */
export const CN_FEED_MAX_PAGES = 30

export type CnWatchFeedDeps = {
  list?: (options: { limit: number; source: string; before?: string }) => Promise<InboxPage | null>
  setTimer?: (run: () => void, ms: number) => unknown
  clearTimer?: (timer: unknown) => void
  /** 翻到页数上限还没翻到见过的条目（更早的那些不念了）；默认写进日志。 */
  onTruncated?: (pages: number) => void
}

/** 开始拉；新条目（带结构化要点的）按时间从旧到新交给 onNew。返回停止函数。 */
export function followCnWatchFeed(onNew: (entries: readonly InboxEntry[]) => void, deps: CnWatchFeedDeps = {}) {
  const list = deps.list ?? ((options) => inboxClient.list(options))
  const setTimer = deps.setTimer ?? ((run, ms) => setTimeout(run, ms))
  const clearTimer = deps.clearTimer ?? ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>))
  const onTruncated =
    deps.onTruncated ??
    ((pages: number) => log.warn('app', t`语音播报：A 股异动一轮来了 ${pages} 页以上，更早的几条没有念`))
  let seen: Set<string> | null = null
  let stopped = false
  let timer: unknown

  /** 从最新的往回翻，直到翻到见过的、没有更多、或页数到上限；哪一页读不到都返回 null。 */
  const readNew = async (known: ReadonlySet<string>): Promise<InboxEntry[] | null> => {
    const fresh: InboxEntry[] = []
    let before: string | undefined
    for (let pages = 0; pages < CN_FEED_MAX_PAGES; pages++) {
      const page = await list({ limit: PAGE, source: SOURCE_CN_WATCH, ...(before ? { before } : {}) }).catch(() => null)
      // 翻到一半读不到：这一轮整轮作废、下一轮重翻（只收前几页会把更早的那些当成见过的条目之后，永远翻不到）。
      if (!page) return null
      const unseen = page.entries.filter((entry) => !known.has(entry.id))
      fresh.push(...unseen)
      const last = page.entries.at(-1)
      if (unseen.length < page.entries.length || !page.hasMore || !last) return fresh
      before = last.id
    }
    onTruncated(CN_FEED_MAX_PAGES)
    return fresh
  }

  const poll = async () => {
    if (seen === null) {
      // 基线只要最新一页：比它旧的本来就不念，往回翻时也翻不过这一页里见过的条目。
      const page = await list({ limit: PAGE, source: SOURCE_CN_WATCH }).catch(() => null)
      if (stopped) return
      if (page) seen = new Set(page.entries.map((entry) => entry.id))
    } else {
      const fresh = await readNew(seen)
      if (stopped) return
      if (fresh) {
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
