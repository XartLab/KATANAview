// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { guessOverlay, guessTitle } from './declaration'

describe('从源码读声明（引擎交回之前的初值）', () => {
  it('overlay = true 的是叠加，没写或 false 的是副图', () => {
    expect(guessOverlay('//@version=6\nindicator("X", overlay = true)\nplot(close)')).toBe(true)
    expect(guessOverlay('//@version=6\nindicator("X", overlay=true, precision=2)\n')).toBe(true)
    expect(guessOverlay('//@version=6\nindicator("X")\nplot(close)')).toBe(false)
    expect(guessOverlay('//@version=6\nindicator("X", overlay = false)\n')).toBe(false)
    expect(guessOverlay('//@version=6\nstrategy("S", overlay=true, initial_capital=1000)\n')).toBe(true)
  })

  it('跨行的声明、标题里带括号与 overlay 字样都不会读错', () => {
    expect(guessOverlay('indicator(\n  "A (overlay = true)",\n  precision = 2\n)\nplot(close)')).toBe(false)
    expect(guessOverlay('indicator(\n  "A",\n  overlay = true\n)\nplot(close)')).toBe(true)
    // 声明后面别处的 overlay = true（比如 plot 的参数）不算。
    expect(guessOverlay('indicator("A")\nplot(close, force_overlay = true)\nx = overlay = true')).toBe(false)
  })

  it('没有声明：当副图；标题读不出：null', () => {
    expect(guessOverlay('plot(close)')).toBe(false)
    expect(guessTitle('plot(close)')).toBeNull()
    expect(guessTitle('//@version=6\nindicator("均线 (EMA)", overlay=true)')).toBe('均线 (EMA)')
    expect(guessTitle("indicator(title = 'T', overlay=true)")).toBe('T')
    expect(guessTitle('indicator(myTitle)')).toBeNull()
  })
})
