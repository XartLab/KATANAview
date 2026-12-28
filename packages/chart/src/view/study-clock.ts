// SPDX-License-Identifier: AGPL-3.0-only

// 跟着时钟走的指标（StudyDef.clock: 'minute'，量比的盘中折算）每过一分钟要重算一次，不能指望有新行情、有操作或倒计时开着才重画
// （#2715 评审：停牌、断流、静态数据时量比停在旧时刻，收盘后仍写「折算中」）。图上有这类指标时排一个对齐到图表时钟下一个整分的定时器，
// 到点让视图重画（重算指标）并通知宿主重读图例，然后排下一个；没有这类指标不排；拆图时清掉。

const MINUTE = 60_000

export type StudyClock = {
  /** 指标或时钟换了：按现在有没有分钟指标重排（有就排到下一个整分，没有就清掉）。 */
  sync(): void
  dispose(): void
}

export function createStudyClock(options: {
  /** 图表的「现在」（毫秒 epoch）。 */
  now: () => number
  /** 图上有没有 clock: 'minute' 的指标。 */
  active: () => boolean
  /** 到了整分：重画并通知宿主。 */
  tick: () => void
}): StudyClock {
  let timer: ReturnType<typeof setTimeout> | null = null
  const clear = () => {
    if (timer !== null) clearTimeout(timer)
    timer = null
  }
  const sync = () => {
    clear()
    if (!options.active()) return
    const delay = MINUTE - (((options.now() % MINUTE) + MINUTE) % MINUTE)
    timer = setTimeout(() => {
      timer = null
      options.tick()
      sync()
    }, delay)
  }
  return { sync, dispose: clear }
}
