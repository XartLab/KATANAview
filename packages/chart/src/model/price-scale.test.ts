import { describe, expect, it } from 'vite-plus/test'
import { PriceScale } from './price-scale'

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
