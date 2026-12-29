// SPDX-License-Identifier: AGPL-3.0-only
// 日线存档的状态（#2499）：给界面一行「A 股数据」用。

import type { Message } from '@katanaview/market/wire/message'

export type DayBarsState = 'ok' | 'filling' | 'down'

export type DayBarsStatus = {
  state: DayBarsState
  /** 已存的最近交易日。 */
  latest: string | null
  /** 现在应该有的最近交易日（17:30 前是上一个）。 */
  expected: string
  /** 默认回补窗口里已存几天、应有几天（休市日不算）、还差几天。 */
  stored: number
  wanted: number
  missing: number
  /** 正在取哪天。 */
  current: string | null
  /** 本次服务开着以来最近一次存下的时刻。 */
  lastOkAt: number | null
  lastError: Message | null
  /** 失败的日子里最早哪时再试。 */
  retryAt: number | null
}

/**
 * 不缺是 ok。缺着而补缺停住了（上游不通、写不进湖）是 down。
 * 最新一天取失败了还没取到、又没有别的缺口能取，是 down；其余缺着的就是在补。
 */
export function dayBarsState(input: {
  missing: readonly string[]
  expected: string
  /** 取失败了、在等重试的日子。 */
  failed: ReadonlySet<string>
  /** 最近一轮因为上游不通或写不进湖停下了，之后还没有成功过。 */
  stalled: boolean
}): DayBarsState {
  const { missing, expected, failed, stalled } = input
  if (missing.length === 0) return 'ok'
  if (stalled) return 'down'
  if (!missing.includes(expected) || !failed.has(expected)) return 'filling'
  return missing.some((date) => !failed.has(date)) ? 'filling' : 'down'
}
