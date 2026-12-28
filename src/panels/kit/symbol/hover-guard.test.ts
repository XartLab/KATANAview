// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { createHoverGuard, focusChartPlot, plotAttr } from './hover-guard'

// 换品种的悬停浮层：选中、Esc、点开完整搜索把它关掉以后，鼠标没动，浏览器会在元素重排后补发一次「指针进入」，
// 悬停浮层又开一遍（用户看到的「弹层不关」）。关过以后到鼠标真的动一下才允许再开。

describe('悬停浮层关掉以后不被补发的进入事件重开', () => {
  it('没关过：进入照常放行', () => {
    expect(createHoverGuard().allows()).toBe(true)
  })

  it('关过：鼠标没动（补发的进入事件，位移为 0）就一直不放行', () => {
    const guard = createHoverGuard()
    guard.dismiss()
    guard.moved({ movementX: 0, movementY: 0 })
    expect(guard.allows()).toBe(false)
  })

  it('关过：鼠标真的动了一下就放行，之后停在块上照常悬停打开', () => {
    const guard = createHoverGuard()
    guard.dismiss()
    guard.moved({ movementX: 0, movementY: 3 })
    expect(guard.allows()).toBe(true)
  })
})

describe('换完品种焦点回到图上', () => {
  it('按面板 id 找绘图区并聚焦；找不到（不是图表、已关）什么也不做', () => {
    const calls: string[] = []
    const plot = { focus: () => calls.push('focus') }
    const root = { querySelector: (selector: string) => (selector === `[${plotAttr}="w1"]` ? plot : null) }
    expect(focusChartPlot('w1', root as never)).toBe(true)
    expect(focusChartPlot('w2', root as never)).toBe(false)
    expect(calls).toEqual(['focus'])
  })
})
