// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { HOST_GESTURE_LOOKBACK_MS, userOperatingWidget } from './widget-gesture'

describe('userOperatingWidget', () => {
  const base = { hovered: true, activationActive: true, sinceHostGestureMs: Number.POSITIVE_INFINITY }

  it('指针在部件上、有未过期的手势、宿主页从没收到过手势：认', () => {
    expect(userOperatingWidget(base)).toBe(true)
  })

  it('指针不在部件上：不认', () => {
    expect(userOperatingWidget({ ...base, hovered: false })).toBe(false)
  })

  it('没有未过期的手势：不认', () => {
    expect(userOperatingWidget({ ...base, activationActive: false })).toBe(false)
  })

  it('宿主页刚收到过手势（窗口里的激活可能是它留下的）：不认，过了回看窗口才认', () => {
    expect(userOperatingWidget({ ...base, sinceHostGestureMs: 400 })).toBe(false)
    expect(userOperatingWidget({ ...base, sinceHostGestureMs: HOST_GESTURE_LOOKBACK_MS })).toBe(false)
    expect(userOperatingWidget({ ...base, sinceHostGestureMs: HOST_GESTURE_LOOKBACK_MS + 1 })).toBe(true)
  })
})
