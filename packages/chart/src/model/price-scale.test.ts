// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { formatAxisPrice } from './format'
import { niceStep, PriceScale } from './price-scale'

const make = (overrides: Partial<ConstructorParameters<typeof PriceScale>[0]> = {}) => {
  const scale = new PriceScale({
    mode: 'normal',
    inverted: false,
    autoScale: true,
    marginTop: 0.1,
    marginBottom: 0.1,
    ...overrides,
  })
  scale.setHeight(500)
  return scale
}

describe('价格轴：自动范围 + 上下边距', () => {
  it('倒置的对数轴仍在低价外留空间，移除标记后恢复用户边距', () => {
    const scale = make({ mode: 'log', inverted: true })
    scale.autoFit(100, 200, 150, 'snap', false, { above: 30, below: 90 })
    expect(scale.yOf(100)).toBeCloseTo(90)
    expect(scale.yOf(200)).toBeCloseTo(450)
    scale.autoFit(100, 200, 150)
    expect(scale.yOf(100)).toBeCloseTo(50)
    expect(scale.yOf(200)).toBeCloseTo(450)
  })

  it('按基准价居中时两端留相同空间，收起窗格时优先保留行情', () => {
    const scale = make({ centerOn: 150 })
    const margins = { above: 90, below: 0 }
    scale.autoFit(100, 200, 150, 'snap', false, margins)
    expect(scale.yOf(200)).toBeCloseTo(90)
    expect(scale.yOf(150)).toBeCloseTo(250)
    scale.setHeight(50)
    scale.autoFit(100, 200, 150, 'snap', false, margins)
    expect(scale.yOf(200)).toBeCloseTo(5)
  })

  it('可见最高价落在上边距处，最低价落在下边距处', () => {
    const scale = make()
    scale.autoFit(100, 200, 150)
    expect(scale.yOf(200)).toBeCloseTo(50)
    expect(scale.yOf(100)).toBeCloseTo(450)
    expect(scale.priceAt(scale.yOf(137))).toBeCloseTo(137)
  })

  it('最高等于最低时撑开一点，不除零', () => {
    const scale = make()
    scale.autoFit(100, 100, 100)
    expect(Number.isFinite(scale.yOf(100))).toBe(true)
    expect(scale.yOf(100)).toBeCloseTo(250)
  })

  it('反转：高价在下', () => {
    const scale = make({ inverted: true })
    scale.autoFit(100, 200, 150)
    expect(scale.yOf(200)).toBeCloseTo(450)
  })

  it('手动后不再跟随自动范围，拉伸以中心为准', () => {
    const scale = make()
    scale.autoFit(100, 200, 150)
    scale.stretch(2)
    expect(scale.autoScale).toBe(false)
    scale.autoFit(1000, 2000, 1500)
    expect(scale.yOf(150)).toBeCloseTo(250)
    expect(scale.yOf(200)).toBeCloseTo(250 - 100)
  })

  it('竖直拖动：价格跟着手走', () => {
    const scale = make()
    scale.autoFit(100, 200, 150)
    const before = scale.priceAt(250)
    scale.shift(40)
    expect(scale.priceAt(290)).toBeCloseTo(before)
  })
})

describe('价格轴：对数与百分比', () => {
  it('对数：等比价格等距', () => {
    const scale = make({ mode: 'log' })
    scale.autoFit(10, 1000, 100)
    expect(scale.yOf(10) - scale.yOf(100)).toBeCloseTo(scale.yOf(100) - scale.yOf(1000))
  })

  it('百分比：以第一根可见收盘为 0%，标签带正负号', () => {
    const scale = make({ mode: 'percent' })
    scale.autoFit(90, 120, 100)
    expect(scale.format(110, 2)).toBe('+10.00%')
    expect(scale.format(95, 2)).toBe('-5.00%')
    expect(scale.format(100, 2)).toBe('0.00%')
  })
})

describe('价格轴：相对基准的涨跌（现价标签的「价格和百分比值」）', () => {
  it('不论坐标模式，都是价格相对第一根可见收盘的涨跌，带正负号', () => {
    for (const mode of ['normal', 'log', 'percent', 'indexed'] as const) {
      const scale = make({ mode })
      scale.autoFit(90, 120, 100)
      expect(scale.percentFromBase(110)).toBe('+10.00%')
      expect(scale.percentFromBase(95)).toBe('-5.00%')
      expect(scale.percentFromBase(100)).toBe('0.00%')
    }
  })
})

describe('价格轴：以 100 为基准', () => {
  it('第一根可见收盘记为 100，之后是 100 加相对它的涨跌百分比；标签是普通的数，不带符号与百分号', () => {
    const scale = make({ mode: 'indexed' })
    scale.autoFit(180, 240, 200)
    expect(scale.toT(200)).toBe(100)
    expect(scale.toT(220)).toBeCloseTo(110)
    expect(scale.toT(190)).toBeCloseTo(95)
    expect(scale.format(220, 2)).toBe('110.00')
    expect(scale.format(190, 2)).toBe('95.00')
    expect(scale.format(200, 2)).toBe('100.00')
  })

  it('基准不是 100 时按涨跌幅换算：基准 50 的品种涨到 55 是 110，跌到 40 是 80', () => {
    const scale = make({ mode: 'indexed' })
    scale.autoFit(40, 60, 50)
    expect(scale.format(55, 2)).toBe('110.00')
    expect(scale.format(40, 2)).toBe('80.00')
    expect(scale.fromT(scale.toT(47.5))).toBeCloseTo(47.5)
    // 基准换了（可见范围平移），同一个价格的读数跟着变。
    scale.autoFit(40, 60, 55)
    expect(scale.format(55, 2)).toBe('100.00')
  })

  it('价格 ↔ 位置往返；刻度落在整齐的数上，y 对得上价格，基准那一格（100）有刻度', () => {
    const scale = make({ mode: 'indexed' })
    scale.autoFit(237.5, 325, 250)
    expect(scale.priceAt(scale.yOf(293.25))).toBeCloseTo(293.25)
    const ticks = scale.ticks(40)
    expect(ticks.length).toBeGreaterThan(2)
    for (const tick of ticks) {
      const shown = scale.toT(tick.price)
      expect(Number(shown.toPrecision(3))).toBeCloseTo(shown, 9)
      expect(tick.y).toBeCloseTo(scale.yOf(tick.price))
    }
    // 基准价 250 的那一格写 100，不是 250。
    const base = ticks.find((tick) => scale.format(tick.price, 2) === '100.00')
    expect(base?.price).toBeCloseTo(250)
  })

  it('跟百分比一样随基准直接到位：不走包络、不缓动', () => {
    const scale = make({ mode: 'indexed' })
    scale.autoFit(100, 110, 100)
    scale.hold(true)
    scale.autoFit(100, 140, 100, 'ease')
    // 上边距 10%：140 往上再留 (140 − 100) ÷ 0.8 × 0.1 = 5，一步到位，没有包络多留的 8%。
    expect(scale.toT(scale.priceAt(0))).toBeCloseTo(145)
  })
})

describe('价格轴：锁定价格与 K 线比例', () => {
  it('比例是每像素的价格范围乘每根 K 线的像素宽；按比例重定范围时中心不动、转手动', () => {
    const scale = make()
    scale.autoFit(100, 200, 150)
    const [low, high] = [scale.priceAt(500), scale.priceAt(0)]
    const ratio = scale.ratio(10)
    expect(ratio).toBeCloseTo(((high - low) / 500) * 10)
    // K 线间距放大一倍：范围缩一半，中心还是原来的中心。
    scale.holdRatio(ratio, 20)
    expect(scale.autoScale).toBe(false)
    expect(scale.priceAt(0) - scale.priceAt(500)).toBeCloseTo((high - low) / 2)
    expect((scale.priceAt(0) + scale.priceAt(500)) / 2).toBeCloseTo((high + low) / 2)
    // 间距缩小到一半：范围放大一倍。
    scale.holdRatio(ratio, 5)
    expect(scale.priceAt(0) - scale.priceAt(500)).toBeCloseTo((high - low) * 2)
  })

  it('百分比坐标里比例按变换后的坐标算', () => {
    const scale = make({ mode: 'percent' })
    scale.autoFit(90, 120, 100)
    const ratio = scale.ratio(8)
    scale.holdRatio(ratio, 16)
    expect(scale.toT(scale.priceAt(0)) - scale.toT(scale.priceAt(500))).toBeCloseTo((ratio * 500) / 16)
  })
})

describe('价格刻度', () => {
  it('取整齐的步长，间距不小于给定像素', () => {
    const scale = make()
    scale.autoFit(100, 200, 150)
    const ticks = scale.ticks(40)
    const steps = ticks.slice(1).map((tick, index) => tick.price - ticks[index].price)
    expect(new Set(steps.map((step) => step.toFixed(6))).size).toBe(1)
    expect(
      [1, 2, 2.5, 5].some((unit) => Math.abs(steps[0] / 10 ** Math.floor(Math.log10(steps[0])) - unit) < 1e-9),
    ).toBe(true)
    for (let index = 1; index < ticks.length; index++)
      expect(Math.abs(ticks[index].y - ticks[index - 1].y)).toBeGreaterThanOrEqual(40)
  })

  it('对数刻度也是好读的数', () => {
    const scale = make({ mode: 'log' })
    scale.autoFit(10, 1000, 100)
    const prices = scale.ticks(40).map((tick) => tick.price)
    expect(prices).toContain(100)
    for (const price of prices) expect(Number(price.toPrecision(2))).toBe(price)
  })

  it('自动范围变化时平滑追过去：第一次直接到位，之后逐帧逼近，够近就停', () => {
    const scale = make()
    scale.autoFit(100, 200, 100, 'ease')
    const first = scale.priceAt(0)
    scale.autoFit(100, 300, 100, 'ease')
    expect(scale.priceAt(0)).toBe(first)
    expect(scale.ease(0.05)).toBe(true)
    const halfway = scale.priceAt(0)
    expect(halfway).toBeGreaterThan(first)
    let frames = 0
    while (scale.ease(1 / 60) && frames < 600) frames++
    expect(frames).toBeLessThan(60)
    scale.autoFit(100, 300, 100, 'snap')
    expect(scale.ease(1 / 60)).toBe(false)
  })

  it('差不到半个像素就不追（照 OpenMarket 的缓动死区），直接到位', () => {
    const scale = make()
    scale.autoFit(100, 200, 100, 'ease')
    const top = scale.priceAt(0)
    scale.autoFit(100, 200.05, 100, 'ease')
    expect(scale.ease(1 / 60)).toBe(false)
    expect(scale.priceAt(0)).toBeGreaterThan(top)
  })

  it('手势中走包络（照 OpenMarket）：价格出界才往外扩并多留 8%，宽出 1.6 倍才收；松手后回到贴合', () => {
    const scale = make()
    scale.autoFit(100, 200, 100, 'snap')
    const fitted = [scale.priceAt(scale.height), scale.priceAt(0)]
    scale.hold(true)
    scale.autoFit(110, 190, 100, 'snap')
    expect([scale.priceAt(scale.height), scale.priceAt(0)]).toEqual(fitted)
    scale.autoFit(105, 220, 100, 'snap')
    const span = 115 / 0.8
    expect(scale.priceAt(0)).toBeCloseTo(220 + span * 0.1 + 0.08 * span)
    expect(scale.priceAt(scale.height)).toBeCloseTo(fitted[0])
    scale.autoFit(150, 160, 100, 'snap')
    const narrow = 10 / 0.8
    expect(scale.priceAt(0)).toBeCloseTo(160 + narrow * 0.1 + 0.08 * narrow)
    scale.hold(false)
    scale.autoFit(150, 160, 100, 'snap')
    expect(scale.priceAt(0)).toBeCloseTo(160 + narrow * 0.1)
  })
})

describe('价格轴：宿主给定价格范围（价格轴联动）', () => {
  it('摆进去的范围就是显示的范围，价格轴转手动，之后自动贴合不再覆盖', () => {
    const scale = make()
    scale.autoFit(100, 200, 150)
    scale.setPriceRange(50, 300)
    expect(scale.autoScale).toBe(false)
    expect(scale.priceRange().low).toBeCloseTo(50)
    expect(scale.priceRange().high).toBeCloseTo(300)
    expect(scale.priceAt(0)).toBeCloseTo(300)
    expect(scale.priceAt(500)).toBeCloseTo(50)
    scale.autoFit(100, 200, 150)
    expect(scale.priceRange().high).toBeCloseTo(300)
  })

  it('对数坐标往返不走样；反转时低高仍是低高', () => {
    const log = make({ mode: 'log' })
    log.autoFit(100, 200, 150)
    log.setPriceRange(10, 1000)
    expect(log.priceRange().low).toBeCloseTo(10)
    expect(log.priceRange().high).toBeCloseTo(1000)
    const inverted = make({ inverted: true })
    inverted.setPriceRange(50, 300)
    expect(inverted.priceRange()).toEqual({ low: 50, high: 300 })
  })

  it('范围不成立（低等于高、不是数）什么也不做', () => {
    const scale = make()
    scale.autoFit(100, 200, 150)
    const before = scale.priceRange()
    scale.setPriceRange(100, 100)
    scale.setPriceRange(Number.NaN, 5)
    expect(scale.priceRange()).toEqual(before)
    expect(scale.autoScale).toBe(true)
  })
})

describe('普通坐标的价格写法', () => {
  it('轴标签就是 formatAxisPrice：按精度、不带千分位（图外的最新价、买卖条也用这一个函数）', () => {
    const scale = make()
    for (const [price, precision] of [
      [107738.5, 1],
      [107272, 1],
      [0.22931, 5],
      [1234567.891, 2],
    ] as const) {
      expect(scale.format(price, precision)).toBe(formatAxisPrice(price, precision))
    }
    expect(scale.format(107272, 1)).toBe('107272.0')
  })
})

describe('价格轴：围绕基准价对称（centerOn）', () => {
  it('可见范围偏在基准价一侧时，上下取离它更远的那边，基准价在轴正中', () => {
    const scale = make({ centerOn: 100 })
    scale.autoFit(98, 108, 100)
    expect(scale.yOf(100)).toBeCloseTo(250)
    // 最远的一边（108）落在上边距处，对称的 92 落在下边距处。
    expect(scale.yOf(108)).toBeCloseTo(50)
    expect(scale.yOf(92)).toBeCloseTo(450)
  })

  it('没给（null）时照可见范围贴合，跟加这个选项之前一样', () => {
    const scale = make()
    scale.autoFit(98, 108, 100)
    expect(scale.yOf(108)).toBeCloseTo(50)
    expect(scale.yOf(98)).toBeCloseTo(450)
    expect(scale.yOf(100)).not.toBeCloseTo(250)
  })

  it('可见范围只有一个价、就在基准价上时也不除零', () => {
    const scale = make({ centerOn: 100 })
    scale.autoFit(100, 100, 100)
    expect(Number.isFinite(scale.yOf(100))).toBe(true)
    expect(scale.yOf(100)).toBeCloseTo(250)
  })

  it('只在常规坐标下对称；改选项后再贴合就生效，改回 null 又回到贴合', () => {
    const log = make({ mode: 'log', centerOn: 100 })
    log.autoFit(98, 108, 100)
    expect(log.yOf(98)).toBeCloseTo(450)
    const scale = make()
    scale.setOptions({ centerOn: 100 })
    scale.autoFit(98, 108, 100)
    expect(scale.yOf(100)).toBeCloseTo(250)
    scale.setOptions({ centerOn: null })
    scale.autoFit(98, 108, 100)
    expect(scale.yOf(98)).toBeCloseTo(450)
  })
})

describe('价格轴：极小价、极端量级与非法操作防护', () => {
  it('niceStep 在极小尺度（< 1e-12）仍使用相对容差，不把 9e-13 压成 1e-13', () => {
    expect(niceStep(9e-13)).toBeCloseTo(1e-12, 24)
    expect(niceStep(2.4e-14)).toBeCloseTo(2.5e-14, 24)
  })

  it('对数轴在极小价位（1e-13..5e-13 与窄幅 1e-11..1.05e-11）不把刻度截断为 0 或 -Infinity', () => {
    const micro = make({ mode: 'log' })
    micro.autoFit(1e-13, 5e-13, 2e-13, 'snap')
    const microTicks = micro.ticks(40)
    expect(microTicks.length).toBeGreaterThanOrEqual(2)
    for (const tick of microTicks) {
      expect(tick.price).toBeGreaterThan(0)
      expect(Number.isFinite(tick.y)).toBe(true)
    }

    const tight = make({ mode: 'log' })
    tight.autoFit(1e-11, 1.05e-11, 1.02e-11, 'snap')
    const tightTicks = tight.ticks(40)
    expect(tightTicks.length).toBeGreaterThanOrEqual(2)
    for (const tick of tightTicks) {
      expect(tick.price).toBeGreaterThan(0)
      expect(Number.isFinite(tick.y)).toBe(true)
    }
  })

  it('stretch 与 holdRatio 遇到非正或非有限参数直接忽略，不把坐标压成 NaN', () => {
    const scale = make()
    scale.autoFit(100, 200, 150, 'snap')
    const before = scale.priceRange()
    scale.stretch(0)
    scale.stretch(-2)
    scale.stretch(Number.NaN)
    scale.holdRatio(1, 0)
    scale.holdRatio(-1, 10)
    scale.holdRatio(Number.POSITIVE_INFINITY, 10)
    expect(scale.priceRange()).toEqual(before)
    expect(Number.isFinite(scale.yOf(150))).toBe(true)
    expect(Number.isFinite(scale.priceAt(250))).toBe(true)
  })
})
