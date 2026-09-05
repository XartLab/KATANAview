// signals.ts —— TapeDelta 6 种足迹信号检测（PRD signal-markers.md v2 §1；CERE-337）。纯函数，不依赖 canvas。
//
//   ABS 吸收        取 bar 高 / 低端各 absExtremeRows 行：该端主动量 ≥ 本 bar 同侧主动总量 × absShare、且在该端严格压过对侧
//                   （"aggresses heavily"；双边均衡的档不算），收盘却不跟——高端主动买 + 收阴 → 看跌 ABS；低端主动卖 + 收阳 → 看涨 ABS
//   IMB 失衡堆叠    复用 imbalance.ts 的 stacked 圆点（Diagonal / Ratio / Min Rows 全在那边判），同侧档位相邻的一段 → 一条 IMB
//   DIV 背离        divLookback 根内严格新高且本 bar delta < 0 → 看跌；严格新低且 delta > 0 → 看涨
//   EXH 衰竭        总量 ≥ 近 exhVolWindow 根均量 × exhVolRatio，且（上影线 ÷ range ≥ exhWickRatio 且收阴）或（下影线 … 且收阳）
//   UA  未完成拍卖  最高档 / 最低档只有一侧成交（bid == 0 或 ask == 0）；最后一根（进行中）bar 不判
//   HVN 高量节点    本 bar POC 量 ≥ 近 hvnWindow 根 POC 量均值 × hvnRatio
//
// v1 公式（avg(20)×2 / ATR×0.3 / 影线量÷实体量 / 多 bar POC 聚集 / CVD 对比 / 双边量 UA）已全部替换；
// 强度 alpha 映射删除（TapeDelta 文档没有，标签一律 100% 不透明）。均值类窗口在序列头部按已有 bar 取部分窗口（≥ 1 根）。
// ATAS Cluster Search 命中以 kind = 'CS' 进同一条 Signal 列表（render/cluster-search.ts），tooltip SIGNALS 区一并列出。

import type { ImbalanceDot } from './imbalance'
import type { CvdPoint } from './cvd'
import type { FootprintBar, FootprintLevel } from './types'

export type SignalKind = 'ABS' | 'IMB' | 'DIV' | 'EXH' | 'UA' | 'HVN' | 'CS'

export type Signal = {
  kind: SignalKind
  /** 触发 bar 在 bars 数组中的下标 */
  barIdx: number
  barTime: number
  /** 锚定价格（ABS / EXH / UA / DIV = 触发端的档位价或 high / low；HVN = POC；IMB = 买堆叠顶档 / 卖堆叠底档；CS = 命中档） */
  price: number
  /** IMB 堆叠区间的最低 / 最高档价 */
  priceLo?: number
  priceHi?: number
  /** buy / sell（IMB）、bull / bear（ABS / DIV / EXH）；UA / HVN / CS 无方向 */
  side?: 'buy' | 'sell' | 'bull' | 'bear'
  /** 触发端（ABS / DIV / EXH / UA）：渲染层据此把标签贴在 bar 顶或 bar 底 */
  at?: 'high' | 'low'
  /** tooltip SIGNALS 区文案：全名 + 触发要点 */
  detail: string
}

export type SignalOptions = {
  /** ABS：极值端行数（默认 3）与该端主动量占同侧总量的最小份额（默认 0.4） */
  absExtremeRows: number
  absShare: number
  /** DIV：严格新高 / 新低的回看根数（默认 20） */
  divLookback: number
  /** EXH：均量窗口（默认 20）、量倍数（默认 1.8）、影线占 range 的最小比例（默认 0.4） */
  exhVolWindow: number
  exhVolRatio: number
  exhWickRatio: number
  /** HVN：POC 均量窗口（默认 20）与倍数（默认 2.0） */
  hvnWindow: number
  hvnRatio: number
}

export const DEFAULT_SIGNAL_OPTIONS: SignalOptions = {
  absExtremeRows: 3,
  absShare: 0.4,
  divLookback: 20,
  exhVolWindow: 20,
  exhVolRatio: 1.8,
  exhWickRatio: 0.4,
  hvnWindow: 20,
  hvnRatio: 2.0,
}

/** 六种信号的全名（tooltip / 标签 title） */
export const SIGNAL_NAMES: Record<SignalKind, string> = {
  ABS: 'Absorption',
  IMB: 'Imbalance Stack',
  DIV: 'Delta Divergence',
  EXH: 'Exhaustion',
  UA: 'Unfinished Auction',
  HVN: 'High Volume Node',
  CS: 'Cluster Search',
}

/** 档位按价格从高到低（宿主给高→低，引擎聚合路径可能低→高；这里统一） */
function byPriceDesc(levels: readonly FootprintLevel[]): FootprintLevel[] {
  return [...levels].sort((a, b) => b.price - a.price)
}

const pct = (part: number, total: number) => (total > 0 ? Math.round((part / total) * 100) : 0)
const fmtInt = (v: number) => (v > 0 ? `+${Math.round(v)}` : String(Math.round(v)))

/**
 * ABS：极值端 absExtremeRows 行的主动量 ≥ 同侧总量 × absShare，且该端主动量严格大于对侧量（确实是"猛打"而非顺势 / 双边均衡分布），
 * 收盘方向与之相反。极值端必须是 bar 的真子集（档位数 > absExtremeRows），否则"极值端"无从谈起。
 */
export function detectAbsorption(bars: readonly FootprintBar[], o: SignalOptions): Signal[] {
  const out: Signal[] = []
  const rows = Math.max(1, Math.round(o.absExtremeRows))
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i]
    const lv = byPriceDesc(b.levels)
    if (lv.length <= rows) continue
    let askTotal = 0
    let bidTotal = 0
    for (const l of lv) {
      askTotal += l.askVolume
      bidTotal += l.bidVolume
    }
    // 高端：主动买猛打、收阴 → 看跌（bid 端吸收）
    if (b.close < b.open && askTotal > 0) {
      let ask = 0
      let bid = 0
      for (let k = 0; k < rows; k++) {
        ask += lv[k].askVolume
        bid += lv[k].bidVolume
      }
      if (ask > 0 && ask >= askTotal * o.absShare && ask > bid) {
        out.push({
          kind: 'ABS',
          barIdx: i,
          barTime: b.time,
          price: lv[0].price,
          side: 'bear',
          at: 'high',
          detail: `${SIGNAL_NAMES.ABS} @ high (${pct(ask, askTotal)}% ask)`,
        })
      }
    }
    // 低端：主动卖猛打、收阳 → 看涨（ask 端吸收）
    if (b.close > b.open && bidTotal > 0) {
      let ask = 0
      let bid = 0
      for (let k = 0; k < rows; k++) {
        const l = lv[lv.length - 1 - k]
        ask += l.askVolume
        bid += l.bidVolume
      }
      if (bid > 0 && bid >= bidTotal * o.absShare && bid > ask) {
        out.push({
          kind: 'ABS',
          barIdx: i,
          barTime: b.time,
          price: lv[lv.length - 1].price,
          side: 'bull',
          at: 'low',
          detail: `${SIGNAL_NAMES.ABS} @ low (${pct(bid, bidTotal)}% bid)`,
        })
      }
    }
  }
  return out
}

/**
 * IMB：复用 imbalance.ts 的 stacked 圆点（不重新判定）。沿 bar 档位从高到低扫描，同侧且档位相邻的 stacked 圆点连成一段，
 * 每段一条 IMB（价格带 = 段的最低 .. 最高档；同一 bar 的两个同侧堆叠若被非堆叠档隔开则各自成条）。
 */
export function detectImbalanceStacks(bars: readonly FootprintBar[], dots: readonly ImbalanceDot[]): Signal[] {
  const out: Signal[] = []
  const byBar = new Map<number, Map<number, ImbalanceDot>>()
  for (const d of dots) {
    if (!d.isStacked) continue
    let m = byBar.get(d.barTime)
    if (!m) {
      m = new Map()
      byBar.set(d.barTime, m)
    }
    m.set(d.price, d)
  }
  if (!byBar.size) return out
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i]
    const m = byBar.get(b.time)
    if (!m) continue
    const lv = byPriceDesc(b.levels)
    let run: { side: ImbalanceDot['side']; prices: number[]; maxRatio: number } | null = null
    const flush = () => {
      if (!run) return
      const hi = run.prices[0]
      const lo = run.prices[run.prices.length - 1]
      out.push({
        kind: 'IMB',
        barIdx: i,
        barTime: b.time,
        // 锚定真实档位（tooltip 列价）：买堆叠取顶档、卖堆叠取底档；标签位置用 priceLo / priceHi 的区间中心
        price: run.side === 'buy' ? hi : lo,
        priceLo: lo,
        priceHi: hi,
        side: run.side,
        detail: `${SIGNAL_NAMES.IMB} ×${run.prices.length} (max ${run.maxRatio >= 99 ? '≥99' : run.maxRatio.toFixed(1)}:1)`,
      })
      run = null
    }
    for (const l of lv) {
      const d = m.get(l.price)
      if (d && run && run.side === d.side) {
        run.prices.push(l.price)
        run.maxRatio = Math.max(run.maxRatio, d.ratio)
      } else {
        flush()
        run = d ? { side: d.side, prices: [l.price], maxRatio: d.ratio } : null
      }
    }
    flush()
  }
  return out
}

/** DIV：divLookback 根内严格新高（平高不算）且 bar delta < 0 → 看跌；严格新低且 delta > 0 → 看涨。序列头部不足回看根数不判。 */
export function detectDivergence(bars: readonly FootprintBar[], o: SignalOptions): Signal[] {
  const out: Signal[] = []
  const n = Math.max(1, Math.round(o.divLookback))
  for (let i = n; i < bars.length; i++) {
    let maxH = -Infinity
    let minL = Infinity
    for (let j = i - n; j < i; j++) {
      if (bars[j].high > maxH) maxH = bars[j].high
      if (bars[j].low < minL) minL = bars[j].low
    }
    const b = bars[i]
    if (b.high > maxH && b.delta < 0) {
      out.push({
        kind: 'DIV',
        barIdx: i,
        barTime: b.time,
        price: b.high,
        side: 'bear',
        at: 'high',
        detail: `${SIGNAL_NAMES.DIV} new ${n}-bar high, Δ ${fmtInt(b.delta)}`,
      })
    }
    if (b.low < minL && b.delta > 0) {
      out.push({
        kind: 'DIV',
        barIdx: i,
        barTime: b.time,
        price: b.low,
        side: 'bull',
        at: 'low',
        detail: `${SIGNAL_NAMES.DIV} new ${n}-bar low, Δ ${fmtInt(b.delta)}`,
      })
    }
  }
  return out
}

/**
 * EXH：巨量（≥ 近 exhVolWindow 根均量 × exhVolRatio）+ 长影（影线 ÷ range ≥ exhWickRatio）+ 反向收盘。
 * 上影线 + 收阴 → 看跌（bar 顶）；下影线 + 收阳 → 看涨（bar 底）。第一根没有均量基线不判。
 */
export function detectExhaustion(bars: readonly FootprintBar[], o: SignalOptions): Signal[] {
  const out: Signal[] = []
  const win = Math.max(1, Math.round(o.exhVolWindow))
  let sum = 0
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i]
    if (i >= 1) {
      const avg = sum / Math.min(i, win)
      const range = b.high - b.low
      if (avg > 0 && range > 0 && b.totalVolume >= avg * o.exhVolRatio) {
        const upper = (b.high - Math.max(b.open, b.close)) / range
        const lower = (Math.min(b.open, b.close) - b.low) / range
        const vol = b.totalVolume / avg
        if (upper >= o.exhWickRatio && b.close < b.open) {
          out.push({
            kind: 'EXH',
            barIdx: i,
            barTime: b.time,
            price: b.high,
            side: 'bear',
            at: 'high',
            detail: `${SIGNAL_NAMES.EXH} ${vol.toFixed(1)}× vol, upper wick ${Math.round(upper * 100)}%`,
          })
        } else if (lower >= o.exhWickRatio && b.close > b.open) {
          out.push({
            kind: 'EXH',
            barIdx: i,
            barTime: b.time,
            price: b.low,
            side: 'bull',
            at: 'low',
            detail: `${SIGNAL_NAMES.EXH} ${vol.toFixed(1)}× vol, lower wick ${Math.round(lower * 100)}%`,
          })
        }
      }
    }
    sum += b.totalVolume
    if (i >= win) sum -= bars[i - win].totalVolume
  }
  return out
}

/** UA：最高档 / 最低档只有一侧成交。最后一根（进行中）bar 的极值天然"未完成"，不判。 */
export function detectUnfinishedAuction(bars: readonly FootprintBar[]): Signal[] {
  const out: Signal[] = []
  const oneSided = (l: FootprintLevel) => (l.askVolume > 0) !== (l.bidVolume > 0)
  for (let i = 0; i < bars.length - 1; i++) {
    const b = bars[i]
    const lv = byPriceDesc(b.levels)
    if (!lv.length) continue
    const top = lv[0]
    const bot = lv[lv.length - 1]
    if (oneSided(top)) {
      out.push({
        kind: 'UA',
        barIdx: i,
        barTime: b.time,
        price: top.price,
        at: 'high',
        detail: `${SIGNAL_NAMES.UA} @ high (${top.askVolume > 0 ? 'ask' : 'bid'} only)`,
      })
    }
    if (bot !== top && oneSided(bot)) {
      out.push({
        kind: 'UA',
        barIdx: i,
        barTime: b.time,
        price: bot.price,
        at: 'low',
        detail: `${SIGNAL_NAMES.UA} @ low (${bot.askVolume > 0 ? 'ask' : 'bid'} only)`,
      })
    }
  }
  return out
}

/** HVN：本 bar POC 量 ≥ 近 hvnWindow 根（不含本根）POC 量均值 × hvnRatio。第一根没有基线不判。 */
export function detectHvn(bars: readonly FootprintBar[], o: SignalOptions): Signal[] {
  const out: Signal[] = []
  const win = Math.max(1, Math.round(o.hvnWindow))
  let sum = 0
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i]
    if (i >= 1) {
      const avg = sum / Math.min(i, win)
      if (avg > 0 && b.pocVolume >= avg * o.hvnRatio) {
        out.push({
          kind: 'HVN',
          barIdx: i,
          barTime: b.time,
          price: b.pocPrice,
          detail: `${SIGNAL_NAMES.HVN} ${(b.pocVolume / avg).toFixed(1)}× avg POC`,
        })
      }
    }
    sum += b.pocVolume
    if (i >= win) sum -= bars[i - win].pocVolume
  }
  return out
}

/**
 * 六种信号汇总（按 barIdx 升序，同 bar 内按 ABS / IMB / DIV / EXH / UA / HVN 顺序）。
 * 签名保留 v1 形状：`cvd` / `tick` 自 v2 起不再参与判定（DIV 改用 bar delta，IMB 直接吃 stacked 圆点）。
 */
export function computeSignals(
  bars: readonly FootprintBar[],
  cvd: readonly CvdPoint[],
  dots: readonly ImbalanceDot[],
  tick: number,
  opts?: Partial<SignalOptions>,
): Signal[] {
  void cvd
  void tick
  const o = { ...DEFAULT_SIGNAL_OPTIONS, ...opts }
  const all = [
    ...detectAbsorption(bars, o),
    ...detectImbalanceStacks(bars, dots),
    ...detectDivergence(bars, o),
    ...detectExhaustion(bars, o),
    ...detectUnfinishedAuction(bars),
    ...detectHvn(bars, o),
  ]
  all.sort((a, b) => a.barIdx - b.barIdx)
  return all
}
