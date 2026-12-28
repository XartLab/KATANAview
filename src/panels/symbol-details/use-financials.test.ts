// SPDX-License-Identifier: AGPL-3.0-only
// 品种详情「财务」的重取节奏（#2759 Codex 评审第 1 条）：取到了也按数据集的刷新间隔再取，不只等换日；取不到照旧 30 秒后再取。
import { describe, expect, it } from 'vite-plus/test'
import { nextFetchDelay } from './use-financials'

describe('财务的重取节奏', () => {
  it('取到了按刷新间隔排下一次（服务端缓存一小时，换日那次可能还是旧表）', () => {
    expect(nextFetchDelay({ kind: 'interval', seconds: 3600 }, false)).toBe(3_600_000)
  })

  it('取不到：照旧 30 秒后再取，不等一小时', () => {
    expect(nextFetchDelay({ kind: 'interval', seconds: 3600 }, true)).toBe(30_000)
    expect(nextFetchDelay({ kind: 'once' }, true)).toBe(30_000)
  })

  it('只取一次、推送的数据集取到后不定时重取（换日、换品种、重连照旧重取）', () => {
    expect(nextFetchDelay({ kind: 'once' }, false)).toBeNull()
    expect(nextFetchDelay({ kind: 'push' }, false)).toBeNull()
  })
})
