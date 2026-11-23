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
