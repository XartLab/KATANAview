// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  DEFAULT_SPAN,
  MIN_SPAN,
  NOW_AT,
  followPrice,
  goLive,
  initialViewport,
  panPrice,
  panTime,
  rightEdge,
  scrollTime,
  stretchPrice,
  visibleWindow,
  wheelFactor,
  zoomPrice,
  zoomTime,
  type Viewport,
} from './heatmap-viewport'

const NOW = 1_000_000
const live = (patch: Partial<Viewport> = {}): Viewport => ({ ...initialViewport(), center: 100, ...patch })

describe('热力图的视图', () => {
  it('默认 120 秒、每档 40 像素；跟随实时时「现在」在 85% 处', () => {
    const view = live()
    const window = visibleWindow(view, NOW, 400)
    expect(window.right - window.left).toBe(DEFAULT_SPAN)
    expect((NOW - window.left) / (window.right - window.left)).toBeCloseTo(NOW_AT)
    expect(window.top - window.bottom).toBe(10)
    expect((window.top + window.bottom) / 2).toBe(100)
  })

  it('滚轮三格约 1.15 倍（ATAS Web 实测：120 秒 → 104.3 秒）', () => {
    expect(DEFAULT_SPAN / wheelFactor(300)).toBeCloseTo(104_348, -1)
    expect(wheelFactor(-300) * wheelFactor(300)).toBeCloseTo(1)
  })

  it('跟随实时时滚轮以「现在」为锚：「现在」线不动，仍然跟随', () => {
    const view = zoomTime(live(), -300, 50, NOW, 1000)
    expect(view.following).toBe(true)
    expect(view.span).toBeCloseTo(DEFAULT_SPAN / 1.15)
    const window = visibleWindow(view, NOW, 400)
    expect((NOW - window.left) / (window.right - window.left)).toBeCloseTo(NOW_AT)
  })

  it('离开实时后滚轮以光标为锚：光标下的时间留在原处', () => {
    const view = live({ following: false, right: NOW - 30_000 })
    const before = visibleWindow(view, NOW, 400)
    const x = 250
    const timeAt = (window: typeof before) => window.left + (x / 1000) * (window.right - window.left)
    const zoomed = zoomTime(view, 600, x, NOW, 1000)
    expect(timeAt(visibleWindow(zoomed, NOW, 400))).toBeCloseTo(timeAt(before))
    expect(zoomed.following).toBe(false)
  })

  it('时间缩放有上下限', () => {
    expect(zoomTime(live(), -100_000, 0, NOW, 1000).span).toBe(MIN_SPAN)
  })

  it('价格轴上滚轮：往下滚每档变矮（ATAS Web 实测：40 → 34.8 像素），中间那档不动、不退出跟随', () => {
    const view = zoomPrice(live(), 300)
    expect(view.pxPerLevel).toBeCloseTo(34.78, 1)
    expect(view.center).toBe(100)
    expect(view.following).toBe(true)
    expect(stretchPrice(live(), -10).pxPerLevel).toBeGreaterThan(40)
  })

  it('横向拖动：时间跟着手走，退出跟随；往右拖看更早的', () => {
    const view = panTime(live(), 100, NOW, 1000)
    expect(view.following).toBe(false)
    expect(view.right).toBeCloseTo(rightEdge(live(), NOW) - DEFAULT_SPAN / 10)
  })

  it('竖直拖动：只改价格，关掉价格跟随，不退出时间跟随；往下拖看更高的价', () => {
    const view = panPrice(live(), 80)
    expect(view.center).toBe(102)
    expect(view.priceFollow).toBe(false)
    expect(view.following).toBe(true)
  })

  it('回到实时：两个跟随都打开，缩放与价格不动', () => {
    const view = goLive(live({ following: false, priceFollow: false, span: 60_000, center: 90 }))
    expect(view).toMatchObject({ following: true, priceFollow: true, span: 60_000, center: 90 })
  })

  it('价格跟随：还没中间时对准中间价；中间价在中间那一半里不动，出去了平滑地挪过去', () => {
    expect(followPrice(initialViewport(), 123, 400, 16).center).toBe(123)
    const view = live()
    // 400 像素 / 40 = 10 档，中间那一半是 ±2.5 档。
    expect(followPrice(view, 102, 400, 16)).toBe(view)
    const moved = followPrice(view, 110, 400, 150)
    expect(moved.center!).toBeGreaterThan(100)
    expect(moved.center!).toBeLessThan(110)
    expect(followPrice({ ...view, priceFollow: false }, 110, 400, 150)).toEqual({ ...view, priceFollow: false })
    expect(followPrice({ ...view, following: false }, 110, 400, 150).center).toBe(100)
  })
})

describe('Shift+滚轮平移时间', () => {
  it('往上滚看更早的并退出跟随，窗口宽度不变；往下滚回到「现在」的位置就重新跟随', () => {
    const back = scrollTime(live(), -100, NOW, 1000)
    expect(back.following).toBe(false)
    expect(back.span).toBe(DEFAULT_SPAN)
    // 100 像素 / 1000 像素宽 × 120 秒 = 12 秒。
    expect(rightEdge(back, NOW)).toBeCloseTo(NOW + DEFAULT_SPAN * (1 - NOW_AT) - 12_000)
    const forward = scrollTime(back, 400, NOW, 1000)
    expect(forward.following).toBe(true)
    expect(scrollTime(back, 50, NOW, 1000).following).toBe(false)
  })
})
