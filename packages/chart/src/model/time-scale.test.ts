// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { TimeScale } from './time-scale'

const make = (count = 100, width = 800, barSpacing = 8, rightOffset = 10) => {
  const scale = new TimeScale({ barSpacing, rightOffset, minBarSpacing: 0.5, maxBarSpacing: 60 })
  scale.setWidth(width)
  scale.setCount(count)
  return scale
}

describe('时间轴：从右往左定位', () => {
  it('最新一根离右边缘「右侧留白」根，居中在自己的格子里', () => {
    const scale = make()
    expect(scale.xOf(99)).toBe(800 - 10 * 8 - 4)
    expect(scale.indexAt(scale.xOf(42))).toBeCloseTo(42)
  })

  it('可见范围按宽度算，并夹在已有数据里', () => {
    const scale = make()
    const range = scale.visibleRange()
    expect(range.to).toBe(99)
    expect(range.from).toBe(99 + 10 - 100 + 1)
  })

  it('往左补历史：视图不跳（同一根还在同一位置）', () => {
    const scale = make()
    const x = scale.xOf(50)
    scale.setCount(150, { prepended: 50 })
    expect(scale.xOf(100)).toBe(x)
  })

  it('新 K 线：在最新处时跟着走；翻到历史时画面不动', () => {
    const live = make()
    live.setCount(101)
    expect(live.xOf(100)).toBe(800 - 10 * 8 - 4)
    const history = make()
    history.scrollBars(-40)
    const x = history.xOf(60)
    history.setCount(101)
    expect(history.xOf(60)).toBe(x)
    // 右边拿掉一根（pop）也一样。
    history.setCount(100)
    expect(history.xOf(60)).toBe(x)
    live.setCount(100)
    expect(live.xOf(99)).toBe(800 - 10 * 8 - 4)
  })
})

describe('时间轴：平移与缩放', () => {
  it('向右拖 = 看更早的', () => {
    const scale = make()
    const before = scale.visibleRange().from
    scale.pan(80)
    expect(scale.visibleRange().from).toBe(before - 10)
  })

  it('以光标为中心缩放：光标下那根不动', () => {
    const scale = make()
    const anchor = 300
    const index = scale.indexAt(anchor)
    scale.zoom(2, anchor)
    expect(scale.barSpacing).toBe(16)
    expect(scale.indexAt(anchor)).toBeCloseTo(index)
  })

  it('间距夹在最小最大之间', () => {
    const scale = make()
    scale.zoom(100, 400)
    expect(scale.barSpacing).toBe(60)
    scale.zoom(0.0001, 400)
    expect(scale.barSpacing).toBe(0.5)
  })

  it('拖不出数据：至少留两根在画面里', () => {
    const scale = make()
    scale.pan(1_000_000)
    expect(scale.visibleRange().to).toBeGreaterThanOrEqual(1)
    scale.pan(-1_000_000)
    expect(scale.visibleRange().from).toBeLessThanOrEqual(98)
  })

  it('适应全部：所有 K 线加留白刚好铺满', () => {
    const scale = make(390)
    scale.fitContent()
    expect(scale.barSpacing).toBeCloseTo(800 / 400)
    expect(scale.visibleRange()).toEqual({ from: 0, to: 389 })
  })

  it('回到实时：留白复位，间距不变', () => {
    const scale = make()
    scale.zoom(2, 400)
    scale.pan(500)
    scale.scrollToRealtime()
    expect(scale.rightOffset).toBe(10)
    expect(scale.barSpacing).toBe(16)
  })

  it('以右边为锚缩放：最新一根在屏幕里时位置不动；翻到历史时右边缘不动', () => {
    const scale = make()
    const x = scale.xOf(99)
    scale.setSpacing(20)
    expect(scale.xOf(99)).toBeCloseTo(x)
    scale.setSpacing(1000)
    expect(scale.barSpacing).toBe(60)
    const history = make()
    history.scrollBars(-60)
    const edge = history.indexAt(800)
    history.setSpacing(4)
    expect(history.indexAt(800)).toBeCloseTo(edge)
  })
  it('逻辑范围：设了读回来一样；间距超出允许范围时夹住、以右边缘为准', () => {
    const scale = new TimeScale({ barSpacing: 8, rightOffset: 5, minBarSpacing: 0.5, maxBarSpacing: 60 })
    scale.setWidth(800)
    scale.setCount(1000)
    scale.setLogicalRange(100.5, 300.5)
    expect(scale.logicalRange().from).toBeCloseTo(100.5)
    expect(scale.logicalRange().to).toBeCloseTo(300.5)
    expect(scale.visibleRange()).toEqual({ from: 101, to: 300 })
    scale.setLogicalRange(500, 501)
    expect(scale.barSpacing).toBe(60)
    expect(scale.logicalRange().to).toBeCloseTo(501)
  })

  it('钉住逻辑范围：宽度变窄后首根末根不变（柱宽被压缩）；不钉就是柱宽不变、露出的左端变少；放开后恢复原样', () => {
    const plain = make(1000, 800, 8, 5)
    plain.setLogicalRange(100.5, 300.5)
    const before = plain.logicalRange()
    plain.setWidth(560)
    expect(plain.logicalRange().from).toBeGreaterThan(before.from + 10)

    const held = make(1000, 800, 8, 5)
    held.setLogicalRange(100.5, 300.5)
    const release = held.holdRange()
    held.setWidth(560)
    expect(held.logicalRange().from).toBeCloseTo(100.5)
    expect(held.logicalRange().to).toBeCloseTo(300.5)
    expect(held.visibleRange()).toEqual({ from: 101, to: 300 })
    held.setWidth(800)
    expect(held.logicalRange().from).toBeCloseTo(100.5)
    release()
    held.setWidth(560)
    expect(held.logicalRange().from).toBeGreaterThan(110)
  })

  it('钉住只放开自己这一次：后一次的钉住不被前一次的放开函数撤掉', () => {
    const scale = make(1000, 800, 8, 5)
    const first = scale.holdRange()
    scale.holdRange()
    first()
    scale.setWidth(560)
    expect(scale.logicalRange().to - scale.logicalRange().from).toBeCloseTo(100, 0)
  })

  it('设成「第 first 根到第 last 根」（边缘正好在柱边上）：可见范围就是这几根，不因浮点误差多出或少掉边上的一根', () => {
    const bad: string[] = []
    for (const width of [333, 640, 800, 937, 1000, 1280])
      for (const first of [0, 7, 101, 523, 1990])
        for (const span of [60, 143, 365, 720, 1000]) {
          // 柱宽没被夹住（宽度 / 根数在 0.01 到 60 之间）才是设的那个范围。
          if (width / span > 60 || width / span < 0.01) continue
          const scale = new TimeScale({ barSpacing: 8, rightOffset: 5, minBarSpacing: 0.01, maxBarSpacing: 60 })
          scale.setWidth(width)
          scale.setCount(3000)
          const last = first + span - 1
          scale.setLogicalRange(first - 0.5, last + 0.5)
          const { from, to } = scale.visibleRange()
          if (from !== first || to !== last) bad.push(`${width}/${first}/${span}: ${from}..${to}`)
        }
    expect(bad).toEqual([])
  })
})
