// SPDX-License-Identifier: AGPL-3.0-only
// 几天几板与按题材分组的金样例（#3004）：cn-limit-window.vectors.json 由 packages/market/scripts/cn_limit_window_reference.py
// （照 TSP 的涨停判定与停牌口径另写的 Python 参考实现）读 cn-limit-window-scenario.json 跑出；这里把同一份日线喂给 TS 实现，逐项对上。
// 重跑：在仓库根目录 `python3 packages/market/scripts/cn_limit_window_reference.py`，再 `pnpm exec vp check --fix` 那个 JSON，再跑这个测试。
import { describe, expect, it } from 'vite-plus/test'
import { limitUpDays, limitUpWindows, nextWindow, ROUND_GAP, windowSortKey } from './cn-limit-window'
import { themeGroups } from './cn-theme-groups'
import vectors from './cn-limit-window.vectors.json'
import type { DatasetRow } from './wire/dataset'

describe('几天几板（金样例，Python 参考实现跑出）', () => {
  it('参考实现与 TS 用同一个间隔', () => expect(vectors.roundGap).toBe(ROUND_GAP))

  it.each(vectors.stocks)('$name', ({ days, limitUp, windows }) => {
    expect(limitUpDays(days, vectors.tickSize)).toEqual(limitUp)
    expect(limitUpWindows(days, vectors.tickSize)).toEqual(windows)
  })
})

describe('昨天的读数接到今天', () => {
  it('今天涨停：多一天多一板；昨天不在一轮里就是首板', () => {
    expect(nextWindow({ days: 3, boards: 2 }, true)).toEqual({ days: 4, boards: 3 })
    expect(nextWindow(null, true)).toEqual({ days: 1, boards: 1 })
  })

  it('今天没涨停：还在同一轮里多一天、板数不变；昨天之前已经断过一天就断了', () => {
    expect(nextWindow({ days: 2, boards: 2 }, false)).toEqual({ days: 3, boards: 2 })
    expect(nextWindow({ days: 3, boards: 2 }, false, 1)).toBeNull()
    expect(nextWindow(null, false)).toBeNull()
  })

  it('和逐日算的一致：每一天的读数都能由前一天的读数接出来（金样例里没有停牌的几只）', () => {
    for (const stock of vectors.stocks.filter((item) => item.days.every((day) => !('halted' in day)))) {
      let missed = 0
      for (let i = 1; i < stock.windows.length; i += 1) {
        const up = stock.limitUp[i] === true
        const before = stock.windows[i - 1]
        // 昨天不在一轮里时只能接出今天的首板（或空），这正是逐日算的结果。
        expect(nextWindow(before, up, missed)).toEqual(stock.windows[i])
        missed = up ? 0 : missed + 1
      }
    }
  })
})

describe('几天几板的排序值', () => {
  it('板数多的在前；同板数天数少的在前；空的排最后', () => {
    const keys = [
      { days: 5, boards: 3 },
      { days: 3, boards: 3 },
      { days: 2, boards: 1 },
      { days: 4, boards: 4 },
    ].map(windowSortKey)
    expect(keys[3]! > keys[1]! && keys[1]! > keys[0]! && keys[0]! > keys[2]!).toBe(true)
    expect(windowSortKey(null)).toBeUndefined()
  })
})

describe('按题材分组（金样例）', () => {
  const rows = vectors.groups.rows as DatasetRow[]
  it.each(vectors.groups.cases)('只看 $focus', ({ focus, groups }) => {
    const got = themeGroups(rows, { reasons: 'reason', boards: 'boards', amount: 'amount' }, focus).map((group) => ({
      theme: group.theme,
      rows: group.rows.map((row) => row.symbol),
      cross: group.cross.map((row) => row.symbol),
      count: group.count,
      maxBoards: group.maxBoards,
      amount: group.amount,
    }))
    expect(got).toEqual(groups)
  })
})
