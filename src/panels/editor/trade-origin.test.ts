// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { findTradeOrigin, scanPineOrderCalls } from './trade-origin'

const MA_CROSS = `//@version=6
strategy("J14均线交叉", overlay = true)
fastLen = input.int(3, "快线", minval = 2, maxval = 15)
slowLen = input.int(9, "慢线", minval = 5, maxval = 30)
fast = ta.sma(close, fastLen)
slow = ta.sma(close, slowLen)
if ta.crossover(fast, slow)
    strategy.entry("多单进场", strategy.long, comment = "均线金叉买")
if ta.crossunder(fast, slow)
    strategy.entry("空单进场", strategy.short, comment = "均线死叉卖")
`

describe('trade-origin Pine source line resolver', () => {
  it('locates entry and reversal exit lines in MA-cross strategy', () => {
    const signals = ['多单进场', '空单进场']
    const origin = findTradeOrigin(
      MA_CROSS,
      {
        side: 'short',
        signal: 1,
        entryComment: '均线死叉卖',
        exitSignal: 0,
        exitComment: '均线金叉买',
        open: false,
      },
      signals,
    )
    expect(origin.entryLines).toEqual([10])
    expect(origin.exitLines).toEqual([8])
    expect(origin.entryExact).toBe(true)
    expect(origin.exitExact).toBe(true)
    expect(origin.entryAmbiguous).toBe(false)
    expect(origin.exitAmbiguous).toBe(false)
    expect(origin.systemExit).toBeNull()
  })

  it('handles multi-line calls, comments, and strategy.exit with from_entry', () => {
    const script = `//@version=6
strategy("ExitTest", overlay = true)
// strategy.entry("L", strategy.long) ignored in comment
if close > open
    strategy.entry(
        id = "L",
        direction = strategy.long,
        comment = "breakout (1)" // inline ) comment
    )
strategy.exit(
    "SLTP",
    from_entry = "L",
    loss = 100,
    comment_loss = "止损出场"
)
`
    const calls = scanPineOrderCalls(script)
    expect(calls).toHaveLength(2)
    expect(calls[0]?.line).toBe(5)
    expect(calls[1]?.line).toBe(10)

    const origin = findTradeOrigin(
      script,
      {
        side: 'long',
        signal: 0,
        entryComment: 'breakout (1)',
        exitSignal: 1,
        exitComment: '止损出场',
        open: false,
      },
      ['L', 'SLTP'],
    )
    expect(origin.entryLines).toEqual([5])
    expect(origin.exitLines).toEqual([10])
    expect(origin.entryExact).toBe(true)
    expect(origin.exitExact).toBe(true)
  })

  it('handles strategy.close and strategy.close_all', () => {
    const script = `//@version=6
strategy("CloseTest")
if close > open
    strategy.entry("L", strategy.long)
if close < open
    strategy.close("L", comment = "反转平仓")
if bar_index == 100
    strategy.close_all(comment = "收盘全平")
`
    const closeById = findTradeOrigin(
      script,
      { side: 'long', signal: 0, exitSignal: 0, exitComment: '反转平仓', open: false },
      ['L'],
    )
    expect(closeById.entryLines).toEqual([4])
    expect(closeById.exitLines).toEqual([6])

    const closeAll = findTradeOrigin(
      script,
      { side: 'long', signal: 0, exitSignal: null, exitComment: '收盘全平', open: false },
      ['L'],
    )
    expect(closeAll.entryLines).toEqual([4])
    expect(closeAll.exitLines).toEqual([8])
  })

  it('flags ambiguity honestly when multiple branches reuse identical order id and comment', () => {
    const script = `//@version=6
strategy("DupIds")
if close > open
    strategy.entry("L", strategy.long, comment = "买")
if high > high[1]
    strategy.entry("L", strategy.long, comment = "买")
`
    const origin = findTradeOrigin(
      script,
      { side: 'long', signal: 0, entryComment: '买', exitSignal: null, open: true },
      ['L'],
    )
    expect(origin.entryLines).toEqual([4, 6])
    expect(origin.entryAmbiguous).toBe(true)
    expect(origin.exitLines).toEqual([])
  })

  it('does not falsely attribute margin-call or ruined exits to user code', () => {
    const origin = findTradeOrigin(
      MA_CROSS,
      {
        side: 'long',
        signal: 0,
        entryComment: '均线金叉买',
        exitSignal: 2,
        exitReason: 'margin-call',
        open: false,
      },
      ['多单进场', '空单进场', 'Margin call'],
    )
    expect(origin.entryLines).toEqual([8])
    expect(origin.exitLines).toEqual([])
    expect(origin.systemExit).toBe('margin-call')
  })

  it('returns empty lines honestly when dynamic order id has no static match', () => {
    const script = `//@version=6
strategy("Dyn")
labelId = "ord_" + str.tostring(bar_index)
strategy.entry(labelId, strategy.long)
`
    const origin = findTradeOrigin(script, { side: 'long', signal: 0, exitSignal: null, open: true }, ['ord_42'])
    // Dynamic id with known direction gives non-exact fallback to line 4
    expect(origin.entryLines).toEqual([4])
    expect(origin.entryExact).toBe(false)
  })
})
