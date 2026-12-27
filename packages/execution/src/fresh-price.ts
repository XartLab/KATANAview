// SPDX-License-Identifier: AGPL-3.0-only

/**
 * 强平能不能认一个价，只在这里定（#3260）：价自己的时间晚于起点 T、不早于已经认过的最新一条、离现在不超过这么久。数据源没给时间的价一律不认。
 *
 * 起点 T：每次启动、开始订阅、重新连上都先问一次交易所服务器时间，问完那一刻的交易所时间加上不确定度（往返的一半）就是 T。
 * 校完以前收到的价、时间不晚于 T 的价（补发的、缓存着的），对强平来说当没来过：不缓存、不重推、不挡后来的价，界面照常显示。
 * 后果：刚连上的头几百毫秒里一闪而过、马上又回来的越线价不会触发强平；价还在线外的话，下一条新价就触发。
 *
 * 价的时间是交易所的，所以「现在」也用校准过的时间（FreshClock），本机时钟快慢不影响。校不上时一条都不认，账户面板写明。
 *
 * 5 秒的依据：币安的标记价流 3 秒来一条（!markPrice@arr，https://developers.binance.com/docs/derivatives/usds-margined-futures/websocket-market-streams/Mark-Price-Stream-for-All-market ），
 * 留 2 秒给网络。
 */
export const FRESH_PRICE_MS = 5000

export type FreshClock = {
  /** 本机时间。 */
  local: () => number
  /** 交易所时间 − 本机时间；对不上是 null。 */
  offset: () => number | null
}

/** 交易所现在几点；对不上是 null。 */
export const exchangeNow = (clock: FreshClock): number | null => {
  const offset = clock.offset()
  return offset === null ? null : clock.local() + offset
}

export type FreshGate = {
  /** 断开或重新连上：等下一次校完时才重新开始认。 */
  reset: () => void
  /** 校完时了，起点是 start；已经有起点的不变。 */
  open: (start: number) => void
  waiting: () => boolean
  /** 这个价认不认；认了就记下它的时间。 */
  take: (at: number | undefined) => at is number
}

export function createFreshGate(clock: FreshClock): FreshGate {
  /** 起点 T；还没校完是 null。 */
  let since: number | null = null
  let newest = -Infinity
  return {
    reset: () => void (since = null),
    open: (start) => {
      if (since !== null) return
      since = start
      newest = start
    },
    waiting: () => since === null,
    take: (at): at is number => {
      const now = exchangeNow(clock)
      if (at === undefined || now === null || since === null) return false
      if (at <= since || at < newest || Math.abs(now - at) > FRESH_PRICE_MS) return false
      newest = at
      return true
    },
  }
}
