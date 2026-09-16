// render/footprint-layout.ts —— Footprint "一根 bar" 的纯布局函数（CERE-327 prefactor，PRD v2 footprint-panel.md §1–§5、§7）。
//
// 输入：该 bar 的档位 + 几何（像素映射闭包）+ 显示选项；输出：三组待画元素（底色矩形 / 描边 / 文本）与 footer。
// 不碰 canvas，不读引擎状态，便于直接单测（`footprint-layout.test.ts`）与多 agent 并行改动：
// 簇类型 / 着色 / 失衡 / POC 各票只在这里加分支，engine.draw() 只负责编排与提交 GPU。
//
// 语义（与 S1 engine 内联版逐字节一致，见 engine.golden.test.ts 快照）：
//   Cell Shape basic    = 等宽 chip，底色 alpha = 0.18 + 0.72 × 本 bar 归一 × intensity
//   Cell Shape advanced = chip 宽随量（chipMin..chipW），三档 alpha base 0.55 / hi 0.8 / POC 0.55 + 金框
//   模式 bidAsk = 中轴 spine 卖左买右；delta = 单向条 + 带符号数；volume = Mono 中性色 / Delta-tinted
//   ATAS 结合（CERE-329）：deltaCentered = 零线居中的双向条；table = bid | ask | vol | Δ 四列；trades = 每档笔数；time = 每档驻留秒
//   LOD labels（数字 + footer）/ blocks（只 chip）/ candles（不画 chip，由调用方画蜡烛）
//   General 组（CERE-330）：colorMode 强制 chip 底色强度按量 / |Δ| / trades / time 归一（delta 额外按符号取色，custom 只换双色）；
//   clusterScaling 决定强度归一的分母（datapoint 本 bar / visibleRange 可见 bars / hybrid = visible×w + bar×(1−w)），
//   只作用于 alpha，chip 宽仍按本 bar 归一（PRD §3）；maxVolumeFilter 档位总量 < N 整档不画；minTextWidth 可用宽 < N 不画数字；
//   numberFormat 走 fmtNotional / fmtCoin 的 auto / raw / k。以上缺省值全部等价于旧行为（golden 快照逐字节不变）。
//   POC Marker 四态 + bar 级 Value Area（CERE-331）：几何在 render/poc-markers.ts，这里只在 POC 行 / VAH·VAL 行挂上元素

import type { ImbalanceSide } from '../imbalance'
import type { CellShape, CustomColors, FootprintColorMode, FootprintFontSize, NumberFormat, PocMarker, VolumeColoring, VolumeUnit } from '../options'
import { fmtCoin, fmtNotional, fmtSigned } from '../paint'
import type { ClusterKind, ClusterScaling, FootprintLevel, NPocStatus } from '../types'
import { imbalanceSideColor, imbalanceTintAlpha, type ImbalanceMarks } from './imbalance-overlay'
import { barValueArea, layoutPocMarker, valueAreaMarks } from './poc-markers'

export type FootprintLod = 'labels' | 'blocks' | 'candles'

/** Footprint 字号（PRD v2 §5：XS 9 / S 10 / Default 11 / L 12.5 / XL 14） */
export const FOOTPRINT_FONT_PX: Record<FootprintFontSize, number> = { xs: 9, s: 10, default: 11, l: 12.5, xl: 14 }

export const FOOTPRINT_FONT_FAMILY = '"JetBrains Mono", ui-monospace, monospace'

export type FpFill = { x: number; y: number; w: number; h: number; side: 0 | 1 | 2; alpha: number; activity: number; phase: number }
export type FpOutline = { x: number; y: number; w: number; h: number; color: string; width: number }
export type FpText = { x: number; y: number; s: string; align: CanvasTextAlign; color: string; font: string }
/** 线段（POC ticks）与带色实心矩形（VA 标记）——CERE-331，画在描边之后、数字之前 */
export type FpLine = { x1: number; y1: number; x2: number; y2: number; color: string; width: number }
export type FpRect = { x: number; y: number; w: number; h: number; color: string }

export type FootprintBarGeom = {
  /** bar 左缘 x */
  x: number
  /** bar 宽 */
  barW: number
  /** chip 列宽（居中于 bar） */
  chipW: number
  /** advanced 最小 chip 宽 */
  chipMin: number
  /** 行高（chip 高，已扣 1px 行距） */
  rowPx: number
  /** 一档的像素高（含行距） */
  cellH: number
  /** tick 大小（phase 用） */
  tick: number
  /** 档位价 → chip 顶边 y */
  cellTop: (price: number) => number
  /** 原始价 → 聚合桶价 */
  snap: (price: number) => number
}

export type FootprintPalette = { sell: string; buy: string; neutral: string }

/** 可见范围各量的最大值（clusterScaling = visibleRange / hybrid 的分母；引擎在 drawFootprint 里对可见 bars 一次扫出） */
export type FootprintVisibleMax = { side: number; total: number; absDelta: number; trades: number; dwell: number }

/** Color mode = custom 时把买 / 卖色换成 customColors（up = 买 / 正 Δ，down = 卖 / 负 Δ），其余原样返回。
 *  引擎给 fills 取色与本模块 footer `D:` 取色共用，保证两处一致。 */
export function resolveFootprintPalette(base: FootprintPalette, colorMode: FootprintColorMode | undefined, custom: CustomColors | undefined): FootprintPalette {
  if (colorMode === 'custom' && custom) return { sell: custom.down, buy: custom.up, neutral: base.neutral }
  return base
}

export type FootprintLayoutOpts = {
  shape: CellShape
  mode: ClusterKind
  lod: FootprintLod
  palette: FootprintPalette
  /** colorIntensity / 100 */
  intensity: number
  fontPx: number
  fontFamily: string
  volumeUnit: VolumeUnit
  volumeColoring: VolumeColoring
  showFooter: boolean
  showNakedPoc: boolean
  /** POC Marker 四态（CERE-331；缺省 both）与 bar 级 Value Area 开关 / 百分比（缺省关 / 70） */
  pocMarker?: PocMarker
  showValueArea?: boolean
  valueAreaPct?: number
  /** 可见范围最大档量（GPU 脉冲 activity 用） */
  globalMaxTotal: number
  colors: { pocMarker: string; nakedPoc: string; fpText: string; labelText: string; up: string; down: string }
  /** withAlpha 实现（避免 render 模块反向依赖 paint 的具体实现签名） */
  withAlpha: (hex: string, a: number) => string
  // ---- General 组（CERE-330）：以下全部可省略，缺省 = 旧行为 ----
  /** ATAS Color mode：缺省 'default' = 各簇类型自己的规则 */
  colorMode?: FootprintColorMode
  /** colorMode = custom 的双色（经 resolveFootprintPalette 替换 palette 的 buy / sell） */
  customColors?: CustomColors
  /** 档位总量（原始量，与 volumeUnit 无关）< N 的档不画 chip 也不画数字；缺省 0 = 不过滤 */
  maxVolumeFilter?: number
  /** 文本可用宽（与 fits() 的 avail 同口径：bidAsk 为半格、table 为列宽）< N px 不画数字；缺省 0 = 只按"放得下才画" */
  minTextWidth?: number
  /** 数字格式，缺省 'auto' */
  numberFormat?: NumberFormat
  /** chip alpha 归一分母策略，缺省 'datapoint'（本 bar）；visibleRange / hybrid 需要 visibleMax，缺 visibleMax 时退回本 bar */
  scaling?: ClusterScaling
  visibleMax?: FootprintVisibleMax
  /** 堆叠失衡 Cell Highlights（CERE-344，PRD v2 §6）：开时 bar.imbalances 的档该侧 chip 加浓 + 数字取失衡色；缺省 = 关 */
  cellHighlights?: boolean
  /** 失衡买 / 卖色（'' 或缺省 = 跟随 palette 同侧色） */
  imbalanceColors?: { buy: string; sell: string }
}

export type FootprintBarInput = {
  levels: readonly FootprintLevel[]
  pocPrice: number
  open: number
  close: number
  npoc?: { status: NPocStatus; filledAt?: number }
  /** 本 bar 的失衡档索引（render/imbalance-overlay.ts imbalanceMarksByBar 的一项；缺省 = 无失衡） */
  imbalances?: ImbalanceMarks
}

export type FootprintBarLayout = {
  fills: FpFill[]
  outlines: FpOutline[]
  texts: FpText[]
  /** POC ticks（CERE-331） */
  lines: FpLine[]
  /** bar 级 VAH / VAL 标记（CERE-331） */
  marks: FpRect[]
  /** 最低 chip 的底边 y（footer 锚点；无档位时 -Infinity） */
  lowestBottom: number
}

/** LOD：barW 决定档位，行高不够字高 + 2 时 labels 降到 blocks（RENDERING-SPEC §4） */
export function lodOf(
  barW: number,
  rowPx: number,
  fontPx: number,
  labelsMin: number,
  blocksMin: number,
  prev?: FootprintLod,
  hysteresisPx = 0,
): FootprintLod {
  // 迟滞：已经在某一档时，要越过阈值 hysteresisPx 才换档。没有迟滞时，barW / 行高只要在阈值上下
  // 抖 1px（价格窗口每帧重算、容器 1px 抖动都会引起），簇内数字就会逐帧出现-消失 —— 这就是
  // 「OFC LOD 文字消失」的直接成因。省略 prev 时行为与旧签名逐字相同（单阈值，无迟滞）。
  const h = prev === undefined || hysteresisPx <= 0 ? 0 : hysteresisPx
  // 阈值按当前档位单向放宽：升档要多走 h，降档要多跌 h，保证同一 barW 不会两边都成立
  const blocksMinEff = prev === 'candles' ? blocksMin + h : blocksMin - h
  const labelsMinEff = prev === 'labels' ? labelsMin - h : labelsMin + h
  const rowMinEff = prev === 'labels' ? fontPx + 2 - h : fontPx + 2 + h
  if (barW < blocksMinEff) return 'candles'
  if (barW < labelsMinEff || rowPx < rowMinEff) return 'blocks'
  return 'labels'
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
const clampA = (a: number) => Math.min(1, Math.max(0.12, a))

/** 一根 bar 的 chip 列布局（纯函数） */
export function layoutFootprintBar(bar: FootprintBarInput, g: FootprintBarGeom, o: FootprintLayoutOpts): FootprintBarLayout {
  const fills: FpFill[] = []
  const outlines: FpOutline[] = []
  const texts: FpText[] = []
  const lines: FpLine[] = []
  const marks: FpRect[] = []
  const cx = g.x + g.barW / 2
  const chipX = cx - g.chipW / 2
  const { chipW, chipMin, rowPx } = g
  const pal = resolveFootprintPalette(o.palette, o.colorMode, o.customColors)
  const cm: FootprintColorMode = o.colorMode ?? 'default'
  const volFilter = o.maxVolumeFilter ?? 0
  const nf: NumberFormat = o.numberFormat ?? 'auto'
  const basicAlpha = (norm: number) => clampA((0.18 + 0.72 * clamp01(norm)) * o.intensity)
  const tierAlpha = (norm: number, isPoc: boolean) => clampA((isPoc ? 0.55 : norm >= 0.7 ? 0.8 : 0.55) * o.intensity)
  const unitOf = (qty: number, price: number) => (o.volumeUnit === 'usd' ? qty * price : qty)
  const fmtUnit = (v: number) => (o.volumeUnit === 'usd' ? fmtNotional(v, nf) : fmtCoin(v, nf))

  let barMaxTotal = 0
  let barMaxSide = 0
  let barMaxAbsDelta = 0
  let barMaxTrades = 0
  let barMaxDwell = 0
  for (const lv of bar.levels) {
    const total = lv.askVolume + lv.bidVolume
    if (total > barMaxTotal) barMaxTotal = total
    const side = lv.bidVolume > lv.askVolume ? lv.bidVolume : lv.askVolume
    if (side > barMaxSide) barMaxSide = side
    const ad = Math.abs(lv.askVolume - lv.bidVolume)
    if (ad > barMaxAbsDelta) barMaxAbsDelta = ad
    if ((lv.trades ?? 0) > barMaxTrades) barMaxTrades = lv.trades ?? 0
    if ((lv.dwellMs ?? 0) > barMaxDwell) barMaxDwell = lv.dwellMs ?? 0
  }
  // alpha 归一分母（clusterScaling）：datapoint = 本 bar 最大；visibleRange = 可见 bars 最大；hybrid = visible×w + bar×(1−w)。
  // 只用于底色强度——chip 宽（advanced）仍按本 bar 归一。
  const effMax = (barMax: number, visMax: number | undefined): number => {
    const s = o.scaling ?? 'datapoint'
    if (s === 'datapoint' || visMax === undefined) return barMax
    if (s === 'visibleRange') return visMax
    const w = clamp01(s.hybrid)
    return visMax * w + barMax * (1 - w)
  }
  const aMaxSide = effMax(barMaxSide, o.visibleMax?.side)
  const aMaxTotal = effMax(barMaxTotal, o.visibleMax?.total)
  const aMaxAbsDelta = effMax(barMaxAbsDelta, o.visibleMax?.absDelta)
  const aMaxTrades = effMax(barMaxTrades, o.visibleMax?.trades)
  const aMaxDwell = effMax(barMaxDwell, o.visibleMax?.dwell)
  const normOf = (v: number, max: number) => (max > 0 ? v / max : 0)
  type Row = {
    price: number
    y: number
    h: number
    bid: number
    ask: number
    total: number
    delta: number
    nb: number
    na: number
    nt: number
    nd: number
    isPoc: boolean
    trades?: number
    dwellMs?: number
    /** trades / time 模式的归一量（数据缺省时 0） */
    nx: number
    /** alpha 用归一量（分母走 clusterScaling）：单边 / 总量 / |Δ| / 笔数 / 驻留 / 本模式量（trades→atr、time→adw、其余 0） */
    ab: number
    aa: number
    at: number
    ad: number
    atr: number
    adw: number
    ax: number
  }
  const rows: Row[] = []
  let lowestBottom = -Infinity
  for (const lv of bar.levels) {
    const total = lv.bidVolume + lv.askVolume
    if (!total) continue
    // ATAS Max volume filter：档位总量（原始量）< N → 整档不画（chip / 数字都不画；bar 归一分母与 footer 仍按全部档位）
    if (volFilter > 0 && total < volFilter) continue
    const yy = g.cellTop(lv.price)
    const atr = normOf(lv.trades ?? 0, aMaxTrades)
    const adw = normOf(lv.dwellMs ?? 0, aMaxDwell)
    rows.push({
      price: lv.price,
      y: yy,
      h: rowPx,
      bid: lv.bidVolume,
      ask: lv.askVolume,
      total,
      delta: lv.askVolume - lv.bidVolume,
      nb: barMaxSide > 0 ? lv.bidVolume / barMaxSide : 0,
      na: barMaxSide > 0 ? lv.askVolume / barMaxSide : 0,
      nt: barMaxTotal > 0 ? total / barMaxTotal : 0,
      nd: barMaxAbsDelta > 0 ? Math.abs(lv.askVolume - lv.bidVolume) / barMaxAbsDelta : 0,
      isPoc: lv.price === bar.pocPrice,
      trades: lv.trades,
      dwellMs: lv.dwellMs,
      nx:
        o.mode === 'trades'
          ? barMaxTrades > 0
            ? (lv.trades ?? 0) / barMaxTrades
            : 0
          : o.mode === 'time'
            ? barMaxDwell > 0
              ? (lv.dwellMs ?? 0) / barMaxDwell
              : 0
            : 0,
      ab: normOf(lv.bidVolume, aMaxSide),
      aa: normOf(lv.askVolume, aMaxSide),
      at: normOf(total, aMaxTotal),
      ad: normOf(Math.abs(lv.askVolume - lv.bidVolume), aMaxAbsDelta),
      atr,
      adw,
      ax: o.mode === 'trades' ? atr : o.mode === 'time' ? adw : 0,
    })
    if (yy + rowPx > lowestBottom) lowestBottom = yy + rowPx
  }
  if (!rows.length) return { fills, outlines, texts, lines, marks, lowestBottom }

  const activity = o.globalMaxTotal > 0 ? Math.min(1, barMaxTotal / o.globalMaxTotal) : 0
  const sideOf = (d: number): 0 | 1 | 2 => (d > 0 ? 1 : d < 0 ? 0 : 2)
  const pocMarker = o.pocMarker ?? 'both'
  // Color mode（非 default）：底色强度一律按该量归一；delta 额外按 Δ 符号取色；custom 只换色板（上面 pal 已替换）
  const cmNorm = (r: Row): number | null => (cm === 'volume' ? r.at : cm === 'delta' ? r.ad : cm === 'trades' ? r.atr : cm === 'time' ? r.adw : null)
  for (const r of rows) {
    const phase = ((Math.abs(r.price / g.tick) % 1) + 1) % 1
    const base = { y: r.y, h: r.h, activity, phase }
    const ov = cmNorm(r)
    const A = (dflt: number) => ov ?? dflt
    const S = (dflt: 0 | 1 | 2): 0 | 1 | 2 => (cm === 'delta' ? sideOf(r.delta) : dflt)
    const tinted = (): 0 | 1 | 2 => (o.volumeColoring === 'mono' ? 2 : sideOf(r.delta))
    /** POC 行：glow（先于金框，让 1px 金框压在光晕之上）→ 1px 金框 → ticks（PRD §7 四态） */
    const markPoc = (x: number, w: number) => {
      const m = layoutPocMarker({ x, y: r.y, w, h: r.h }, pocMarker, o.lod, o.colors.pocMarker, o.withAlpha)
      if (m.glow) outlines.push(m.glow)
      outlines.push({ x, y: r.y, w, h: r.h, color: o.colors.pocMarker, width: 1 })
      lines.push(...m.ticks)
    }
    const fillStart = fills.length
    if (o.shape === 'basic') {
      if (o.mode === 'bidAsk') {
        const half = chipW / 2
        fills.push({ ...base, x: chipX, w: half, side: S(0), alpha: basicAlpha(A(r.ab)) })
        fills.push({ ...base, x: chipX + half, w: chipW - half, side: S(1), alpha: basicAlpha(A(r.aa)) })
      } else if (o.mode === 'delta' || o.mode === 'table') {
        // table：整格底色按 Δ 符号 + 量归一（ATAS Bid×Ask+Volume+Delta 表格）
        fills.push({ ...base, x: chipX, w: chipW, side: S(sideOf(r.delta)), alpha: basicAlpha(A(r.at)) })
      } else if (o.mode === 'deltaCentered') {
        // 零线在 chip 中心，正向右负向左；basic 下宽仍随 |Δ|（否则看不出方向）
        if (r.delta !== 0) {
          const w = Math.max(chipMin / 2, r.nd * (chipW / 2))
          fills.push({ ...base, x: r.delta > 0 ? cx : cx - w, w, side: S(sideOf(r.delta)), alpha: basicAlpha(A(r.at)) })
        }
      } else if (o.mode === 'trades' || o.mode === 'time') {
        fills.push({ ...base, x: chipX, w: chipW, side: S(tinted()), alpha: basicAlpha(A(r.ax)) })
      } else {
        fills.push({ ...base, x: chipX, w: chipW, side: S(tinted()), alpha: basicAlpha(A(r.at)) })
      }
      if (r.isPoc) markPoc(chipX, chipW)
    } else {
      if (o.mode === 'bidAsk') {
        const half = chipW / 2
        if (r.bid > 0) {
          const bw = Math.max(chipMin / 2, r.nb * half)
          fills.push({ ...base, x: cx - bw, w: bw, side: S(0), alpha: tierAlpha(A(r.ab), r.isPoc) })
        }
        if (r.ask > 0) {
          const aw = Math.max(chipMin / 2, r.na * half)
          fills.push({ ...base, x: cx, w: aw, side: S(1), alpha: tierAlpha(A(r.aa), r.isPoc) })
        }
        if (r.isPoc) markPoc(cx - half, chipW)
      } else if (o.mode === 'delta') {
        const w = chipMin + r.nd * (chipW - chipMin)
        fills.push({ ...base, x: cx - w / 2, w, side: S(sideOf(r.delta)), alpha: tierAlpha(A(r.at), r.isPoc) })
        if (r.isPoc) markPoc(cx - w / 2, w)
      } else if (o.mode === 'deltaCentered') {
        if (r.delta !== 0) {
          const w = Math.max(chipMin / 2, r.nd * (chipW / 2))
          fills.push({ ...base, x: r.delta > 0 ? cx : cx - w, w, side: S(sideOf(r.delta)), alpha: tierAlpha(A(r.at), r.isPoc) })
        }
        if (r.isPoc) markPoc(cx - chipW / 2, chipW)
      } else if (o.mode === 'table') {
        // 表格：整格宽用满 chipW，底色按 Δ 符号 + 三档 alpha
        fills.push({ ...base, x: chipX, w: chipW, side: S(sideOf(r.delta)), alpha: tierAlpha(A(r.at), r.isPoc) })
        if (r.isPoc) markPoc(chipX, chipW)
      } else if (o.mode === 'trades' || o.mode === 'time') {
        const w = chipMin + r.nx * (chipW - chipMin)
        fills.push({ ...base, x: cx - w / 2, w, side: S(tinted()), alpha: tierAlpha(A(r.ax), r.isPoc) })
        if (r.isPoc) markPoc(cx - w / 2, w)
      } else {
        const w = chipMin + r.nt * (chipW - chipMin)
        fills.push({ ...base, x: cx - w / 2, w, side: S(tinted()), alpha: tierAlpha(A(r.at), r.isPoc) })
        if (r.isPoc) markPoc(cx - w / 2, w)
      }
    }
    // CERE-344 Cell Highlights（PRD v2 §6）：失衡档该侧加浓——Bid×Ask 只作用在该侧条，其余模式作用在整格底色；
    // 单行 +0.15，堆叠 +0.35 并描 1px 同侧色边（失衡色 = 自定义色或色板同侧色）
    const mark = o.cellHighlights ? bar.imbalances?.get(r.price) : undefined
    if (mark) {
      const tintSide = mark.side === 'buy' ? 1 : 0
      const color = imbalanceSideColor(mark.side, pal, o.imbalanceColors)
      for (let k = fillStart; k < fills.length; k++) {
        const f = fills[k]
        if (o.mode === 'bidAsk' && f.side !== tintSide) continue
        f.alpha = imbalanceTintAlpha(f.alpha, mark.isStacked)
        if (mark.isStacked) outlines.push({ x: f.x, y: f.y, w: f.w, h: f.h, color, width: 1 })
      }
    }
    // 附加：Naked POC（Flowsurface 语义，默认关）——POC chip 橙色粗边；Filled 细边
    if (r.isPoc && o.showNakedPoc && bar.npoc) {
      outlines.push({ x: chipX - 1, y: r.y - 1, w: chipW + 2, h: r.h + 2, color: o.colors.nakedPoc, width: bar.npoc.status === 'naked' ? 2 : 1 })
    }
  }

  // bar 级 Value Area（ATAS；CERE-331）：从 POC 行贪心扩到 valueAreaPct%，VAH/VAL 行 chip 左缘 3px 淡金标记 + 细轨
  if (o.showValueArea) {
    const va = barValueArea(rows, bar.pocPrice, o.valueAreaPct ?? 70)
    if (va) {
      const vahRow = rows.find((r) => r.price === va.vah)
      const valRow = rows.find((r) => r.price === va.val)
      if (vahRow && valRow) marks.push(...valueAreaMarks(vahRow, valRow, chipX, o.colors.pocMarker, o.withAlpha))
    }
  }

  // advanced：实体外框包住 open..close 范围内的 chip 列（1px 蜡烛方向色）
  if (o.shape === 'advanced') {
    const bodyTop = g.cellTop(g.snap(Math.max(bar.open, bar.close)))
    const bodyBot = g.cellTop(g.snap(Math.min(bar.open, bar.close))) + g.cellH
    outlines.push({
      x: chipX - 1,
      y: bodyTop,
      w: chipW + 2,
      h: Math.max(2, bodyBot - bodyTop - 1),
      color: o.withAlpha(bar.close >= bar.open ? o.colors.up : o.colors.down, 0.9),
      width: 1,
    })
  }

  if (o.lod === 'labels') {
    const font = `${o.fontPx}px ${o.fontFamily}`
    // ATAS Min cluster width for text：可用宽 < minTextWidth 直接不画；否则仍按"放得下才画"（字宽 ≈ 0.62 × 字号）
    const minTextW = o.minTextWidth ?? 0
    const fits = (s: string, avail: number) => avail >= minTextW && s.length * o.fontPx * 0.62 <= avail
    for (const r of rows) {
      const cy = r.y + r.h / 2
      // CERE-344：失衡数字取失衡色（Bid×Ask / Table 只染该侧那一个数，其余模式染本档唯一的数）
      const imb = o.cellHighlights ? bar.imbalances?.get(r.price) : undefined
      const imbColor = imb ? imbalanceSideColor(imb.side, pal, o.imbalanceColors) : null
      const colorFor = (side: ImbalanceSide | 'any') => (imbColor && (side === 'any' || imb!.side === side) ? imbColor : o.colors.fpText)
      if (o.mode === 'bidAsk') {
        const sb = fmtUnit(unitOf(r.bid, r.price))
        const sa = fmtUnit(unitOf(r.ask, r.price))
        if (o.shape === 'basic') {
          if (fits(sb, chipW / 2 - 2)) texts.push({ x: chipX + chipW / 4, y: cy, s: sb, align: 'center', color: colorFor('sell'), font })
          if (fits(sa, chipW / 2 - 2)) texts.push({ x: chipX + (3 * chipW) / 4, y: cy, s: sa, align: 'center', color: colorFor('buy'), font })
        } else {
          if (r.bid > 0 && fits(sb, chipW / 2)) texts.push({ x: cx - 3, y: cy, s: sb, align: 'right', color: colorFor('sell'), font })
          if (r.ask > 0 && fits(sa, chipW / 2)) texts.push({ x: cx + 3, y: cy, s: sa, align: 'left', color: colorFor('buy'), font })
        }
      } else if (o.mode === 'delta' || o.mode === 'deltaCentered') {
        const s = fmtSigned(unitOf(r.delta, r.price), fmtUnit)
        if (fits(s, chipW - 4)) texts.push({ x: cx, y: cy, s, align: 'center', color: colorFor('any'), font })
      } else if (o.mode === 'table') {
        // bid | ask | vol | Δ 四列等宽右对齐；放不下逐级降字号到 7px，再放不下只留底色
        const cols = [fmtUnit(unitOf(r.bid, r.price)), fmtUnit(unitOf(r.ask, r.price)), fmtUnit(unitOf(r.total, r.price)), fmtSigned(unitOf(r.delta, r.price), fmtUnit)]
        const colW = chipW / 4
        const maxLen = Math.max(...cols.map((c) => c.length))
        let px = colW - 3 >= minTextW ? o.fontPx : 0
        while (px >= 7 && maxLen * px * 0.62 > colW - 3) px -= 1
        if (px >= 7) {
          const tfont = `${px}px ${o.fontFamily}`
          for (let k = 0; k < 4; k++) {
            const color = k === 0 ? colorFor('sell') : k === 1 ? colorFor('buy') : o.colors.fpText
            texts.push({ x: chipX + colW * (k + 1) - 2, y: cy, s: cols[k], align: 'right', color, font: tfont })
          }
        }
      } else if (o.mode === 'trades') {
        const s = r.trades === undefined ? '—' : String(r.trades)
        if (fits(s, chipW - 4)) texts.push({ x: cx, y: cy, s, align: 'center', color: colorFor('any'), font })
      } else if (o.mode === 'time') {
        const s = r.dwellMs === undefined ? '—' : `${(r.dwellMs / 1000).toFixed(1)}s`
        if (fits(s, chipW - 4)) texts.push({ x: cx, y: cy, s, align: 'center', color: colorFor('any'), font })
      } else {
        const s = fmtUnit(unitOf(r.total, r.price))
        if (fits(s, chipW - 4)) texts.push({ x: cx, y: cy, s, align: 'center', color: colorFor('any'), font })
      }
    }
    // footer：bar 最低 chip 下 6px，两行 `V:` / `D:`（PRD v2 §7）——按全部档位求和（maxVolumeFilter 只隐藏 chip，不改 bar 总量）
    if (o.showFooter) {
      let vol = 0
      let del = 0
      for (const lv of bar.levels) {
        vol += unitOf(lv.bidVolume + lv.askVolume, lv.price)
        del += unitOf(lv.askVolume - lv.bidVolume, lv.price)
      }
      const fy = lowestBottom + 6
      const ffont = `10px ${o.fontFamily}`
      texts.push({ x: cx, y: fy + 5, s: `V: ${fmtUnit(vol)}`, align: 'center', color: o.colors.labelText, font: ffont })
      texts.push({
        x: cx,
        y: fy + 17,
        s: `D: ${fmtSigned(del, fmtUnit)}`,
        align: 'center',
        color: del > 0 ? pal.buy : del < 0 ? pal.sell : o.colors.labelText,
        font: ffont,
      })
    }
  }
  return { fills, outlines, texts, lines, marks, lowestBottom }
}
