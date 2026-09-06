// signals.test.ts —— 6 种 TapeDelta 信号检测（PRD signal-markers.md v2 §1 / CERE-337）与 CVD（cvd-indicator.md §2.3）的纯函数回归。
//
// 与 v1 的语义差异（本票改写）：
//   ABS  v1 = 总量 > avg(20)×2 且实体 < 0.3 ATR → v2 = 极值端 3 行主动量 ≥ 同侧总量 40%（且压过对侧）+ 反向收盘
//   DIV  v1 = 对比 CVD[i−N]                → v2 = 本 bar delta 符号与新高 / 新低相反
//   EXH  v1 = 影线量 ÷ 实体量 > 2         → v2 = 总量 ≥ 均量 × 1.8 且影线 ÷ range ≥ 0.4 + 反向收盘
//   UA   v1 = 极值档双边量都 ≥ 25% 最大档且后续未突破 → v2 = 极值档只有一侧成交（进行中 bar 仍不判）
//   HVN  v1 = 连续 3 根 POC 落在 5 tick 内（区间信号） → v2 = 本 bar POC 量 ≥ 近 20 根 POC 均值 × 2（单 bar 信号）
//   IMB  仍复用 imbalance.ts 的 stacked 圆点，改为按档位数组相邻分段（不再按 tick × 1.5 价格连续拆段）
//   strength / endBarIdx 字段删除（TapeDelta 无强度 alpha 映射；HVN 不再是区间）
import { describe, expect, it } from 'vitest'
import { computeCvd } from './cvd'
import { computeImbalanceDots } from './imbalance'
import {
  computeSignals,
  DEFAULT_SIGNAL_OPTIONS,
  detectAbsorption,
  detectDivergence,
  detectExhaustion,
  detectHvn,
  detectImbalanceStacks,
  detectUnfinishedAuction,
} from './signals'
import type { FootprintBar } from './types'

const TICK = 0.01
const T0 = 1_700_000_000

function bar(i: number, levels: Array<[price: number, bid: number, ask: number]>, oc?: [number, number]): FootprintBar {
  const lv = levels.map(([price, bidVolume, askVolume]) => ({ price, bidVolume, askVolume }))
  const prices = lv.map((l) => l.price)
  let poc = lv[0]
  for (const l of lv) if (l.bidVolume + l.askVolume > poc.bidVolume + poc.askVolume) poc = l
  const bidVolume = lv.reduce((s, l) => s + l.bidVolume, 0)
  const askVolume = lv.reduce((s, l) => s + l.askVolume, 0)
  const high = Math.max(...prices)
  const low = Math.min(...prices)
  return {
    time: T0 + i * 60,
    open: oc ? oc[0] : prices[0],
    high,
    low,
    close: oc ? oc[1] : prices[prices.length - 1],
    levels: lv,
    totalVolume: bidVolume + askVolume,
    delta: askVolume - bidVolume,
    bidVolume,
    askVolume,
    pocPrice: poc.price,
    pocVolume: poc.bidVolume + poc.askVolume,
  }
}

/** 平淡 bar：5 档双边 10/10（POC 12/12 在 base+0.02），总量 104，delta 0 */
function calm(i: number, base = 100): FootprintBar {
  return bar(i, [
    [base + 0.04, 10, 10],
    [base + 0.03, 10, 10],
    [base + 0.02, 12, 12],
    [base + 0.01, 10, 10],
    [base, 10, 10],
  ])
}

describe('computeCvd（PRD cvd-indicator.md §2.3 示例）', () => {
  it('delta +100 −50 +200 0 +300 0 +100 → CVD 100 50 250 250 550 550 650，从第 3 根起 reliable', () => {
    const deltas = [100, -50, 200, 0, 300, 0, 100]
    const bars = deltas.map((d, i) => ({ ...calm(i), delta: d }))
    const out = computeCvd(bars, 2)
    expect(out.map((p) => p.cvd)).toEqual([100, 50, 250, 250, 550, 550, 650])
    expect(out.map((p) => p.reliable)).toEqual([false, false, true, true, true, true, true])
  })

  it('reliableMin=3 时要多等一根', () => {
    const bars = [100, -50, 200, 10, 0].map((d, i) => ({ ...calm(i), delta: d }))
    expect(computeCvd(bars, 3).map((p) => p.reliable)).toEqual([false, false, false, true, true])
  })
})

describe('ABS 吸收（极值端主动量 ≥ 同侧总量 × 0.4，且该端压过对侧，收盘反向）', () => {
  /** 高端三行主动买 140 / 157 = 89%，且 140 ≥ 同端 bid 60；open 100.03 → close 100.02 收阴 */
  const absorbedTop = (i: number) =>
    bar(i, [[100.08, 20, 50], [100.07, 22, 50], [100.06, 18, 40], [100.05, 5, 5], [100.04, 5, 5], [100.03, 6, 4], [100.02, 5, 3]], [100.03, 100.02])

  it('高端主动买猛打 + 收阴 → 看跌 ABS，锚定最高档；detail 带占比', () => {
    const out = detectAbsorption([absorbedTop(0)], DEFAULT_SIGNAL_OPTIONS)
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ kind: 'ABS', barIdx: 0, side: 'bear', at: 'high', price: 100.08 })
    expect(out[0].detail).toBe('Absorption @ high (89% ask)')
  })

  it('低端主动卖猛打 + 收阳 → 看涨 ABS，锚定最低档', () => {
    const b = bar(0, [[100.08, 3, 5], [100.07, 4, 6], [100.06, 5, 5], [100.05, 5, 5], [100.04, 40, 18], [100.03, 50, 22], [100.02, 50, 20]], [100.07, 100.08])
    const out = detectAbsorption([b], DEFAULT_SIGNAL_OPTIONS)
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ side: 'bull', at: 'low', price: 100.02 })
  })

  it('同样的分布但收盘顺势（收阳）→ 不是吸收', () => {
    const b = bar(0, [[100.08, 20, 50], [100.07, 22, 50], [100.06, 18, 40], [100.05, 5, 5], [100.04, 5, 5], [100.03, 6, 4], [100.02, 5, 3]], [100.02, 100.08])
    expect(detectAbsorption([b], DEFAULT_SIGNAL_OPTIONS)).toHaveLength(0)
  })

  it('低端 bid 份额够（83%）但同端 ask 更大（顺势分布）→ 不触发；双边均衡的平淡 bar 不触发；档位数 ≤ extremeRows 也不触发', () => {
    const trend = bar(0, [[100.05, 0, 3], [100.04, 1, 30], [100.03, 1, 30], [100.02, 1, 30], [100.01, 5, 5], [100.0, 4, 4]], [100.0, 100.05])
    expect(detectAbsorption([trend], DEFAULT_SIGNAL_OPTIONS)).toHaveLength(0)
    // bid == ask 逐档均衡（低端 bid 90% 份额但没有压过对侧）→ 不是"猛打"
    const balanced = bar(0, [[100.03, 5, 5], [100.02, 30, 30], [100.01, 10, 10], [100.0, 5, 5]], [100.0, 100.02])
    expect(detectAbsorption([balanced], DEFAULT_SIGNAL_OPTIONS)).toHaveLength(0)
    const tiny = bar(1, [[100.02, 1, 40], [100.01, 1, 40], [100.0, 1, 1]], [100.02, 100.0])
    expect(detectAbsorption([tiny], DEFAULT_SIGNAL_OPTIONS)).toHaveLength(0)
    // 放宽 absShare 到 0.9 后高端 89% 不够
    expect(detectAbsorption([absorbedTop(0)], { ...DEFAULT_SIGNAL_OPTIONS, absShare: 0.9 })).toHaveLength(0)
  })
})

describe('IMB 失衡堆叠（复用 imbalance.ts 的 stacked 圆点）', () => {
  it('对角线连续 3 档 ask ≥ 2.5× 下一档 bid → 一条 buy IMB，价格带 = 三档范围', () => {
    const b = bar(0, [[100.04, 1, 1], [100.03, 1, 90], [100.02, 1, 90], [100.01, 1, 90], [100.0, 1, 1]])
    const dots = computeImbalanceDots([b], { method: 'diagonal', ratio: 2.5, stackedMinCount: 3, maxAge: 10 })
    const out = detectImbalanceStacks([b], dots)
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ kind: 'IMB', barIdx: 0, side: 'buy', priceLo: 100.01, priceHi: 100.03, price: 100.03 })
    expect(out[0].detail).toBe('Imbalance Stack ×3 (max 90.0:1)')
  })

  it('只有 2 档失衡（未达 Min Rows）→ 无 stacked 圆点 → 无 IMB；同 bar 两段同侧堆叠被非堆叠档隔开 → 两条', () => {
    const two = bar(0, [[100.03, 1, 1], [100.02, 1, 90], [100.01, 1, 90], [100.0, 1, 1]])
    expect(detectImbalanceStacks([two], computeImbalanceDots([two], { method: 'diagonal', ratio: 2.5, stackedMinCount: 3, maxAge: 10 }))).toHaveLength(0)
    // 100.05 / 100.04 两档把上下两段隔开（100.05 ask 1 vs 100.04 bid 50 不失衡；100.04 只是单行卖失衡）
    const split = bar(1, [
      [100.08, 1, 90],
      [100.07, 1, 90],
      [100.06, 1, 90],
      [100.05, 1, 1],
      [100.04, 50, 1],
      [100.03, 1, 90],
      [100.02, 1, 90],
      [100.01, 1, 90],
      [100.0, 1, 1],
    ])
    const out = detectImbalanceStacks([split], computeImbalanceDots([split], { method: 'diagonal', ratio: 2.5, stackedMinCount: 3, maxAge: 10 }))
    expect(out.map((s) => `${s.side}:${s.priceLo}-${s.priceHi}@${s.price}`)).toEqual(['buy:100.06-100.08@100.08', 'buy:100.01-100.03@100.03'])
    // 卖堆叠锚定底档（sell = 本档 bid vs 更高一档 ask：100.04..100.02 三档各 90 vs 1）
    const sell = bar(2, [[100.05, 1, 1], [100.04, 90, 1], [100.03, 90, 1], [100.02, 90, 1], [100.01, 1, 1], [100.0, 1, 1]])
    const sellOut = detectImbalanceStacks([sell], computeImbalanceDots([sell], { method: 'diagonal', ratio: 2.5, stackedMinCount: 3, maxAge: 10 }))
    expect(sellOut.map((s) => `${s.side}:${s.priceLo}-${s.priceHi}@${s.price}`)).toEqual(['sell:100.02-100.04@100.02'])
  })
})

describe('DIV 背离（严格新高 + delta < 0 / 严格新低 + delta > 0）', () => {
  it('20 根内严格新高但 delta 为负 → 看跌 DIV；新低且 delta 为正 → 看涨 DIV', () => {
    const bars: FootprintBar[] = Array.from({ length: 20 }, (_, i) => calm(i))
    bars.push(bar(20, [[100.1, 50, 10], [100.09, 50, 10]])) // 新高，delta −80
    bars.push(bar(21, [[99.9, 10, 50], [99.89, 10, 50]])) // 新低，delta +80
    const out = detectDivergence(bars, DEFAULT_SIGNAL_OPTIONS)
    expect(out.map((s) => `${s.barIdx}:${s.side}:${s.at}`)).toEqual(['20:bear:high', '21:bull:low'])
    expect(out[0].price).toBe(100.1)
    expect(out[0].detail).toBe('Delta Divergence new 20-bar high, Δ -80')
  })

  it('平高（== 前 20 根最高）不算新高；新高但 delta ≥ 0 不算背离；不足回看根数不判', () => {
    const bars: FootprintBar[] = Array.from({ length: 20 }, (_, i) => calm(i))
    bars.push(bar(20, [[100.04, 50, 10], [100.03, 50, 10]])) // high 100.04 = 平高
    expect(detectDivergence(bars, DEFAULT_SIGNAL_OPTIONS)).toHaveLength(0)
    bars.push(bar(21, [[100.1, 10, 50], [100.09, 10, 50]])) // 新高但 delta +80
    expect(detectDivergence(bars, DEFAULT_SIGNAL_OPTIONS)).toHaveLength(0)
    const short = [calm(0), bar(1, [[100.1, 50, 10]])]
    expect(detectDivergence(short, DEFAULT_SIGNAL_OPTIONS)).toHaveLength(0)
    expect(detectDivergence(short, { ...DEFAULT_SIGNAL_OPTIONS, divLookback: 1 })).toHaveLength(1)
  })
})

describe('EXH 衰竭（巨量 + 长影 + 反向收盘）', () => {
  /** 前 3 根均量 104；本根总量 238 ≥ 104 × 1.8；上影线 (100.08 − 100.03) / 0.06 = 83%；收阴 */
  const spike = (i: number) =>
    bar(i, [[100.08, 20, 50], [100.07, 22, 50], [100.06, 18, 40], [100.05, 5, 5], [100.04, 5, 5], [100.03, 6, 4], [100.02, 5, 3]], [100.03, 100.02])

  it('上影线 + 收阴 → 看跌 EXH 锚定 high；下影线 + 收阳 → 看涨 EXH 锚定 low', () => {
    const bars = [calm(0), calm(1), calm(2), spike(3)]
    const out = detectExhaustion(bars, DEFAULT_SIGNAL_OPTIONS)
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ kind: 'EXH', barIdx: 3, side: 'bear', at: 'high', price: 100.08 })
    expect(out[0].detail).toBe('Exhaustion 2.3× vol, upper wick 83%')
    const bull = bar(3, [[100.09, 5, 5], [100.08, 5, 6], [100.07, 60, 80], [100.06, 50, 60], [100.05, 0, 80]], [100.08, 100.09])
    const out2 = detectExhaustion([calm(0), calm(1), calm(2), bull], DEFAULT_SIGNAL_OPTIONS)
    expect(out2).toHaveLength(1)
    expect(out2[0]).toMatchObject({ side: 'bull', at: 'low', price: 100.05 })
  })

  it('量不够（< 均量 × 1.8）、影线不够（< 40% range）或收盘顺势 → 不触发；第一根无基线不判', () => {
    const lowVol = bar(3, [[100.08, 2, 5], [100.07, 2, 5], [100.06, 2, 4], [100.05, 1, 1], [100.04, 1, 1], [100.03, 1, 1], [100.02, 1, 1]], [100.03, 100.02])
    expect(detectExhaustion([calm(0), calm(1), calm(2), lowVol], DEFAULT_SIGNAL_OPTIONS)).toHaveLength(0)
    const shortWick = bar(3, [[100.08, 20, 50], [100.07, 22, 50], [100.06, 18, 40], [100.05, 5, 5], [100.04, 5, 5], [100.03, 6, 4], [100.02, 5, 3]], [100.07, 100.02])
    expect(detectExhaustion([calm(0), calm(1), calm(2), shortWick], DEFAULT_SIGNAL_OPTIONS)).toHaveLength(0)
    const withTrend = bar(3, [[100.08, 20, 50], [100.07, 22, 50], [100.06, 18, 40], [100.05, 5, 5], [100.04, 5, 5], [100.03, 6, 4], [100.02, 5, 3]], [100.02, 100.03])
    expect(detectExhaustion([calm(0), calm(1), calm(2), withTrend], DEFAULT_SIGNAL_OPTIONS)).toHaveLength(0)
    expect(detectExhaustion([spike(0)], DEFAULT_SIGNAL_OPTIONS)).toHaveLength(0)
  })
})

describe('UA 未完成拍卖（极值档单侧成交；进行中 bar 不判）', () => {
  const oneSidedTop = (i: number) => bar(i, [[100.03, 0, 3], [100.02, 40, 40], [100.01, 40, 40], [100.0, 10, 10]])

  it('最高档只有 ask → UA@high；最低档只有 bid → UA@low；两端都单侧 → 两条', () => {
    const out = detectUnfinishedAuction([oneSidedTop(0), calm(1)])
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ kind: 'UA', barIdx: 0, at: 'high', price: 100.03 })
    expect(out[0].side).toBeUndefined()
    expect(out[0].detail).toBe('Unfinished Auction @ high (ask only)')
    const both = bar(0, [[100.03, 5, 0], [100.02, 40, 40], [100.0, 0, 7]])
    expect(detectUnfinishedAuction([both, calm(1)]).map((s) => `${s.at}:${s.price}`)).toEqual(['high:100.03', 'low:100'])
  })

  it('极值档双边都有成交 → 不触发；最后一根（进行中）bar 排除，补一根之后才出现', () => {
    expect(detectUnfinishedAuction([calm(0), calm(1)])).toHaveLength(0)
    expect(detectUnfinishedAuction([calm(0), oneSidedTop(1)])).toHaveLength(0)
    expect(detectUnfinishedAuction([calm(0), oneSidedTop(1), calm(2)]).map((s) => s.barIdx)).toEqual([1])
  })
})

describe('HVN 高量节点（POC 量 ≥ 近 20 根 POC 均值 × 2）', () => {
  it('前 20 根 POC 均 24，本根 POC 60 ≥ 48 → HVN 锚定 POC；detail 带倍数', () => {
    const bars = Array.from({ length: 20 }, (_, i) => calm(i))
    bars.push(bar(20, [[100.03, 10, 10], [100.02, 30, 30], [100.01, 10, 10]]))
    const out = detectHvn(bars, DEFAULT_SIGNAL_OPTIONS)
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ kind: 'HVN', barIdx: 20, price: 100.02 })
    expect(out[0].side).toBeUndefined()
    expect(out[0].detail).toBe('High Volume Node 2.5× avg POC')
  })

  it('均值只看最近 20 根：更早的巨量 POC 滑出窗口后不再拉高基线；POC 不足 2× 不触发；第一根不判', () => {
    const bars = [bar(0, [[100.02, 500, 500]]), ...Array.from({ length: 20 }, (_, i) => calm(i + 1))]
    bars.push(bar(21, [[100.03, 10, 10], [100.02, 30, 30], [100.01, 10, 10]]))
    // 窗口 = bars[1..20]（均 24）→ 60 ≥ 48 触发；若窗口把 bars[0] 的 1000 算进来（均 ~70）就不会
    expect(detectHvn(bars, DEFAULT_SIGNAL_OPTIONS).map((s) => s.barIdx)).toEqual([21])
    const weak = [...Array.from({ length: 20 }, (_, i) => calm(i)), bar(20, [[100.03, 10, 10], [100.02, 22, 22], [100.01, 10, 10]])]
    expect(detectHvn(weak, DEFAULT_SIGNAL_OPTIONS)).toHaveLength(0)
    expect(detectHvn([bar(0, [[100.02, 500, 500]])], DEFAULT_SIGNAL_OPTIONS)).toHaveLength(0)
  })
})

describe('computeSignals', () => {
  it('六种汇总后按 barIdx 升序，同 bar 内 ABS → IMB → DIV → EXH → UA → HVN；cvd / tick 参数不再参与判定', () => {
    const bars = Array.from({ length: 20 }, (_, i) => calm(i))
    // 第 21 根：极值端只有 ask（UA）+ POC 巨量（HVN）+ 新高且 delta < 0（DIV）
    bars.push(bar(20, [[100.1, 0, 5], [100.09, 90, 60], [100.08, 10, 5]], [100.09, 100.08]))
    bars.push(calm(21))
    const all = computeSignals(bars, computeCvd(bars), [], TICK)
    for (let i = 1; i < all.length; i++) expect(all[i].barIdx).toBeGreaterThanOrEqual(all[i - 1].barIdx)
    expect(all.filter((s) => s.barIdx === 20).map((s) => s.kind)).toEqual(['DIV', 'UA', 'HVN'])
    expect(all.every((s) => !('strength' in s))).toBe(true)
  })
})
