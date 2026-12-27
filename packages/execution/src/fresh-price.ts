// SPDX-License-Identifier: AGPL-3.0-only

/**
 * 强平能不能认一个价，只在这里定（#3260）：价自己的时间晚于这次连上（或服务启动、开始订阅）、不早于已经认过的最新一条、离现在不超过这么久。
 * 断线后补发的、乱序迟到的、缓存着的价都过不了，只更新显示，不触发强平。数据源没给时间的价一律不认。
 *
 * 5 秒的依据：币安的标记价流 3 秒来一条（!markPrice@arr，https://developers.binance.com/docs/derivatives/usds-margined-futures/websocket-market-streams/Mark-Price-Stream-for-All-market ），
 * 留 2 秒给网络。时间差取绝对值：本机时钟慢了，补发的旧价不会因此像是新的；本机时钟差 5 秒以上就不强平。
 */
export const FRESH_PRICE_MS = 5000

export type FreshGate = {
  /** 断开或重新连上：之前的时间都不算了。 */
  reset: () => void
  /** 这个价认不认；认了就记下它的时间。 */
  take: (at: number | undefined) => at is number
}

export function createFreshGate(now: () => number): FreshGate {
  let since = now()
  let newest = -Infinity
  return {
    reset: () => void (since = now()),
    take: (at): at is number => {
      if (at === undefined || at <= since || at < newest || Math.abs(now() - at) > FRESH_PRICE_MS) return false
      newest = at
      return true
    },
  }
}
