// SPDX-License-Identifier: AGPL-3.0-only

/**
 * 强平能不能认一个价，只在这里定（#3260）：价自己的时间晚于这次连上（或服务启动、开始订阅）、不早于已经认过的最新一条、离现在不超过这么久。
 * 断线后补发的、乱序迟到的、缓存着的价都过不了，不触发强平。数据源没给时间的价一律不认。
 *
 * 价的时间是交易所的，所以「现在」和「连上那一刻」都用按交易所服务器时间校准过的时间（FreshClock），本机时钟快慢不影响。
 * 校不上时一条都不认，账户面板写明。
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
  /** 断开或重新连上：之前的时间都不算了。 */
  reset: () => void
  /** 这个价认不认；认了就记下它的时间。 */
  take: (at: number | undefined) => at is number
}

export function createFreshGate(clock: FreshClock): FreshGate {
  let start = clock.local()
  /** 连上那一刻的交易所时间：校准之前连上的，第一次校上时换算。 */
  let since: number | null = exchangeNow(clock)
  let newest = -Infinity
  return {
    reset: () => {
      start = clock.local()
      since = exchangeNow(clock)
    },
    take: (at): at is number => {
      const offset = clock.offset()
      if (at === undefined || offset === null) return false
      since ??= start + offset
      if (at <= since || at < newest || Math.abs(clock.local() + offset - at) > FRESH_PRICE_MS) return false
      newest = at
      return true
    },
  }
}
