// signals.ts —— TapeDelta 6 种信号检测（PRD signal-markers.md §3；openspec T5）。纯函数，不依赖 canvas。
//
//   ABS 吸收      bar 总量 > avg(20) × absVolumeRatio 且 实体 < ATR(14) × absBodyRatio
//   IMB 失衡堆叠  同侧连续 ≥ stackedMinCount 档失衡（由 imbalance.ts 的 stacked 圆点分组得到）
//   DIV 背离      价格创 divLookback 周期新高且 CVD ≤ CVD[i−N]（看跌）；新低且 CVD ≥ CVD[i−N]（看涨）
//   EXH 衰竭      影线量 / 实体量 > exhWickBodyRatio 且收盘方向与影线方向相反
//   UA  未完成拍卖 bar 的 high/low 档双边量都 ≥ 本 bar 最大档量 × uaMinVolRatio，且后续 bar 未突破该 high/low
//   HVN 高量节点  连续 ≥ hvnMinBars 根 bar 的 POC 落在 tick × hvnProximityTicks 的价格带内
//
// 每条信号带 strength（0..1，映射 alpha）与 detail（信号面板文案）。

import type { ImbalanceDot } from './imbalance'
import type { CvdPoint } from './cvd'
import type { FootprintBar } from './types'

export type SignalKind = 'ABS' | 'IMB' | 'DIV' | 'EXH' | 'UA' | 'HVN'

export type Signal = {
  kind: SignalKind
  /** 触发 bar 在 bars 数组中的下标（HVN/IMB 为区间起点） */
  barIdx: number
  barTime: number
  /** 区间信号的终点下标（HVN） */
  endBarIdx?: number
  /** 锚定价格（ABS = 最大失衡档；EXH/UA = high 或 low；DIV = 新高/新低价；HVN/IMB = 区间中心） */
  price: number
  priceLo?: number
  priceHi?: number
  /** buy/sell（IMB、UA 用 buy=low 侧 / sell=high 侧）、bull/bear（DIV、EXH） */
  side?: 'buy' | 'sell' | 'bull' | 'bear'
  /** 0..1，渲染 alpha 映射（PRD §3.1：强度越高越不透明） */
  strength: number
  /** 信号面板文案（触发条件的具体数值） */
  detail: string
}

export type SignalOptions = {
  absVolumeRatio: number
  absBodyRatio: number
  absAvgWindow: number
  atrWindow: number
  divLookback: number
  exhWickBodyRatio: number
  uaMinVolRatio: number
  hvnProximityTicks: number
  hvnMinBars: number
  stackedMinCount: number
}

export const DEFAULT_SIGNAL_OPTIONS: SignalOptions = {
  absVolumeRatio: 2.0,
  absBodyRatio: 0.3,
  absAvgWindow: 20,
  atrWindow: 14,
  divLookback: 20,
  exhWickBodyRatio: 2.0,
  uaMinVolRatio: 0.25,
  hvnProximityTicks: 5,
  hvnMinBars: 3,
  stackedMinCount: 3,
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

/** 简单 ATR：TR 的 SMA（窗口不足时用已有 TR 平均） */
export function computeAtr(bars: readonly FootprintBar[], window: number): number[] {
  const atr: number[] = new Array(bars.length)
  const trs: number[] = new Array(bars.length)
  let sum = 0
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i]
    const prevC = i > 0 ? bars[i - 1].close : b.close
    const tr = Math.max(b.high - b.low, Math.abs(b.high - prevC), Math.abs(b.low - prevC))
    trs[i] = tr
    sum += tr
    if (i >= window) sum -= trs[i - window]
    atr[i] = sum / Math.min(i + 1, window)
  }
  return atr
}

export function detectAbsorption(bars: readonly FootprintBar[], o: SignalOptions): Signal[] {
  const out: Signal[] = []
  if (bars.length < 2) return out
  const atr = computeAtr(bars, o.atrWindow)
  let volSum = 0
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i]
    if (i >= 1) {
      const n = Math.min(i, o.absAvgWindow)
      const avg = volSum / n
      const threshold = avg * o.absVolumeRatio
      const body = Math.abs(b.close - b.open)
      if (avg > 0 && b.totalVolume > threshold && body < atr[i] * o.absBodyRatio) {
        // 锚定在 |ask − bid| 最大的档
        let best = b.levels[0]
        let bestImb = -1
        for (const lv of b.levels) {
          const imb = Math.abs(lv.askVolume - lv.bidVolume)
          if (imb > bestImb) {
            bestImb = imb
            best = lv
          }
        }
        const ratio = b.totalVolume / threshold
        out.push({
          kind: 'ABS',
          barIdx: i,
          barTime: b.time,
          price: best ? best.price : b.close,
          strength: clamp01(0.5 + (ratio - 1) * 0.5),
          detail: `vol ${ratio.toFixed(1)}× thr · body ${(atr[i] > 0 ? body / atr[i] : 0).toFixed(2)} ATR`,
        })
      }
    }
    volSum += b.totalVolume
    if (i >= o.absAvgWindow) volSum -= bars[i - o.absAvgWindow].totalVolume
  }
  return out
}

/** stacked 失衡圆点按 (bar, side) 分组成连续价格带 → IMB 信号 */
export function detectImbalanceStacks(
  bars: readonly FootprintBar[],
  dots: readonly ImbalanceDot[],
  o: SignalOptions,
  tick: number,
): Signal[] {
  const out: Signal[] = []
  const idxByTime = new Map<number, number>()
  bars.forEach((b, i) => idxByTime.set(b.time, i))
  const groups = new Map<string, ImbalanceDot[]>()
  for (const d of dots) {
    if (!d.isStacked) continue
    const key = `${d.barTime}|${d.side}`
    const arr = groups.get(key)
    if (arr) arr.push(d)
    else groups.set(key, [d])
  }
  for (const [key, arr] of groups) {
    const idx = idxByTime.get(arr[0].barTime)
    if (idx === undefined) continue
    arr.sort((a, b) => a.price - b.price)
    // 拆成价格连续（相邻档差 ≤ 1.5 tick）的段
    let start = 0
    for (let k = 1; k <= arr.length; k++) {
      const brk = k === arr.length || arr[k].price - arr[k - 1].price > tick * 1.5
      if (!brk) continue
      const seg = arr.slice(start, k)
      start = k
      if (seg.length < o.stackedMinCount) continue
      const lo = seg[0].price
      const hi = seg[seg.length - 1].price
      const maxRatio = Math.max(...seg.map((d) => d.ratio))
      out.push({
        kind: 'IMB',
        barIdx: idx,
        barTime: arr[0].barTime,
        price: (lo + hi) / 2,
        priceLo: lo,
        priceHi: hi,
        side: key.endsWith('buy') ? 'buy' : 'sell',
        // 3 档 0.6 → 5+ 档 1.0（PRD §3.2 颜色深度表示堆叠强度）
        strength: clamp01(0.6 + (seg.length - o.stackedMinCount) * 0.2),
        detail: `${seg.length} levels · max ${maxRatio.toFixed(1)}:1`,
      })
    }
  }
  return out
}

export function detectDivergence(bars: readonly FootprintBar[], cvd: readonly CvdPoint[], o: SignalOptions): Signal[] {
  const out: Signal[] = []
  const n = o.divLookback
  for (let i = n; i < bars.length; i++) {
    let maxH = -Infinity
    let minL = Infinity
    for (let j = i - n; j < i; j++) {
      if (bars[j].high > maxH) maxH = bars[j].high
      if (bars[j].low < minL) minL = bars[j].low
    }
    const b = bars[i]
    const c0 = cvd[i - n].cvd
    const c1 = cvd[i].cvd
    // 严格新高/新低（平高不算创新高）
    if (b.high > maxH && c1 <= c0) {
      out.push({
        kind: 'DIV',
        barIdx: i,
        barTime: b.time,
        price: b.high,
        side: 'bear',
        strength: 0.9,
        detail: `price ↑ new ${n}-bar high, CVD ${c1 - c0 <= 0 ? '≤' : ''} ${Math.round(c1 - c0)}`,
      })
    } else if (b.low < minL && c1 >= c0) {
      out.push({
        kind: 'DIV',
        barIdx: i,
        barTime: b.time,
        price: b.low,
        side: 'bull',
        strength: 0.9,
        detail: `price ↓ new ${n}-bar low, CVD +${Math.round(c1 - c0)}`,
      })
    }
  }
  return out
}

export function detectExhaustion(bars: readonly FootprintBar[], o: SignalOptions): Signal[] {
  const out: Signal[] = []
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i]
    const bodyTop = Math.max(b.open, b.close)
    const bodyBot = Math.min(b.open, b.close)
    let upperWick = 0
    let lowerWick = 0
    let body = 0
    for (const lv of b.levels) {
      const v = lv.bidVolume + lv.askVolume
      if (lv.price > bodyTop) upperWick += v
      else if (lv.price < bodyBot) lowerWick += v
      else body += v
    }
    // 实体量为 0 的退化 bar（全 bar 就一两个档）不判：比值无意义；影线量还得占 bar 总量的 ≥20% 才算"量在影线上"
    if (!(body > 0) || !(b.totalVolume > 0)) continue
    const denom = body
    const minWick = b.totalVolume * 0.2
    // 上影线量大 + 收阴 → 看跌衰竭（high 端）；下影线量大 + 收阳 → 看涨衰竭（low 端）
    if (upperWick >= minWick && upperWick / denom > o.exhWickBodyRatio && b.close < b.open) {
      const r = upperWick / denom
      out.push({
        kind: 'EXH',
        barIdx: i,
        barTime: b.time,
        price: b.high,
        priceLo: bodyTop,
        priceHi: b.high,
        side: 'bear',
        strength: clamp01(0.5 + (r - o.exhWickBodyRatio) * 0.15),
        detail: `upper wick ${r >= 99 ? '≥99' : r.toFixed(1)}× body, close ↓`,
      })
    } else if (lowerWick >= minWick && lowerWick / denom > o.exhWickBodyRatio && b.close > b.open) {
      const r = lowerWick / denom
      out.push({
        kind: 'EXH',
        barIdx: i,
        barTime: b.time,
        price: b.low,
        priceLo: b.low,
        priceHi: bodyBot,
        side: 'bull',
        strength: clamp01(0.5 + (r - o.exhWickBodyRatio) * 0.15),
        detail: `lower wick ${r >= 99 ? '≥99' : r.toFixed(1)}× body, close ↑`,
      })
    }
  }
  return out
}

export function detectUnfinishedAuction(bars: readonly FootprintBar[], o: SignalOptions): Signal[] {
  const out: Signal[] = []
  // 最后一根（进行中）bar 的高低点天然"未被测试"，不判：否则每根实时 bar 都会顶着两条 UA
  for (let i = 0; i < bars.length - 1; i++) {
    const b = bars[i]
    if (!b.levels.length) continue
    let maxTotal = 0
    for (const lv of b.levels) maxTotal = Math.max(maxTotal, lv.bidVolume + lv.askVolume)
    const minVol = maxTotal * o.uaMinVolRatio
    if (!(minVol > 0)) continue
    let hiLv = b.levels[0]
    let loLv = b.levels[0]
    for (const lv of b.levels) {
      if (lv.price > hiLv.price) hiLv = lv
      if (lv.price < loLv.price) loLv = lv
    }
    // high 侧：双边量都够，且后续 bar 没有突破该 high
    if (hiLv.bidVolume >= minVol && hiLv.askVolume >= minVol) {
      let broken = false
      for (let j = i + 1; j < bars.length; j++) {
        if (bars[j].high > b.high) {
          broken = true
          break
        }
      }
      if (!broken) {
        out.push({
          kind: 'UA',
          barIdx: i,
          barTime: b.time,
          price: hiLv.price,
          side: 'sell',
          strength: clamp01(Math.min(hiLv.bidVolume, hiLv.askVolume) / maxTotal + 0.4),
          detail: `high ${hiLv.bidVolume}×${hiLv.askVolume} both sides, untested`,
        })
      }
    }
    if (loLv !== hiLv && loLv.bidVolume >= minVol && loLv.askVolume >= minVol) {
      let broken = false
      for (let j = i + 1; j < bars.length; j++) {
        if (bars[j].low < b.low) {
          broken = true
          break
        }
      }
      if (!broken) {
        out.push({
          kind: 'UA',
          barIdx: i,
          barTime: b.time,
          price: loLv.price,
          side: 'buy',
          strength: clamp01(Math.min(loLv.bidVolume, loLv.askVolume) / maxTotal + 0.4),
          detail: `low ${loLv.bidVolume}×${loLv.askVolume} both sides, untested`,
        })
      }
    }
  }
  return out
}

export function detectHvn(bars: readonly FootprintBar[], o: SignalOptions, tick: number): Signal[] {
  const out: Signal[] = []
  const prox = tick * o.hvnProximityTicks
  let i = 0
  while (i < bars.length) {
    if (!bars[i].pocPrice) {
      i++
      continue
    }
    let lo = bars[i].pocPrice
    let hi = lo
    let j = i + 1
    while (j < bars.length) {
      const p = bars[j].pocPrice
      if (!p) break
      const nlo = Math.min(lo, p)
      const nhi = Math.max(hi, p)
      if (nhi - nlo > prox + 1e-9) break
      lo = nlo
      hi = nhi
      j++
    }
    const count = j - i
    if (count >= o.hvnMinBars) {
      let vol = 0
      for (let k = i; k < j; k++) vol += bars[k].pocVolume
      out.push({
        kind: 'HVN',
        barIdx: i,
        endBarIdx: j - 1,
        barTime: bars[i].time,
        price: (lo + hi) / 2,
        priceLo: lo,
        priceHi: hi,
        strength: clamp01(0.5 + (count - o.hvnMinBars) * 0.1),
        detail: `${count} bars POC within ${o.hvnProximityTicks} ticks · POC vol ${Math.round(vol)}`,
      })
      i = j
    } else {
      i++
    }
  }
  return out
}

export function computeSignals(
  bars: readonly FootprintBar[],
  cvd: readonly CvdPoint[],
  dots: readonly ImbalanceDot[],
  tick: number,
  opts?: Partial<SignalOptions>,
): Signal[] {
  const o = { ...DEFAULT_SIGNAL_OPTIONS, ...opts }
  const all = [
    ...detectAbsorption(bars, o),
    ...detectImbalanceStacks(bars, dots, o, tick),
    ...detectDivergence(bars, cvd, o),
    ...detectExhaustion(bars, o),
    ...detectUnfinishedAuction(bars, o),
    ...detectHvn(bars, o, tick),
  ]
  all.sort((a, b) => a.barIdx - b.barIdx)
  return all
}
