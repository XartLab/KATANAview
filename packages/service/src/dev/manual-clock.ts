// SPDX-License-Identifier: AGPL-3.0-only
// 测试车道的时钟：手动拨。now() 返回设定的值，every(ms, tick) 只登记不计时；设时间时把登记的 tick 同步跑一遍。
// 这样 setTime 一返回（连同下面等出站帧写完），该推的数据已经在路上，比「等下一个 100ms 定时器」更确定（#324）。

import type { ServiceClock } from '@katanaview/market/wire/clock'

export type ManualClock = ServiceClock & {
  /** 设时间并跑一遍登记的 tick。 */
  set(now: number): void
  /** 登记着的定时数（测试看有没有泄漏）。 */
  active(): number
}

export function createManualClock(start: number): ManualClock {
  let now = start
  const ticks = new Set<() => void>()
  return {
    now: () => now,
    every(_ms, tick) {
      ticks.add(tick)
      return () => {
        ticks.delete(tick)
      }
    },
    set(next) {
      now = next
      for (const tick of ticks) tick()
    },
    active: () => ticks.size,
  }
}

/** 假交易所只在重试时推进时间，签名、行情时间戳和网络连接仍用原来的钟。 */
export function createRetryClock() {
  let ahead = 0
  const now = () => performance.now() + ahead
  return {
    now,
    after(ms: number, run: () => void) {
      // 三轮 2 秒的限频退避和 6 秒的收单期都走满，按每轮实际等待三分之一推进假交易所。
      const deadline = now() + ms
      return setTimeout(() => {
        ahead += Math.max(0, deadline - now())
        run()
      }, ms / 3)
    },
  }
}
