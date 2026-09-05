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

import type { ImbalanceSide } from '../imbalance'
import type { CellShape, FootprintFontSize, VolumeColoring, VolumeUnit } from '../options'
import { fmtCoin, fmtNotional, fmtSigned } from '../paint'
import type { ClusterKind, FootprintLevel, NPocStatus } from '../types'
import { imbalanceSideColor, imbalanceTintAlpha, type ImbalanceMarks } from './imbalance-overlay'

export type FootprintLod = 'labels' | 'blocks' | 'candles'

/** Footprint 字号（PRD v2 §5：XS 9 / S 10 / Default 11 / L 12.5 / XL 14） */
export const FOOTPRINT_FONT_PX: Record<FootprintFontSize, number> = { xs: 9, s: 10, default: 11, l: 12.5, xl: 14 }

export const FOOTPRINT_FONT_FAMILY = '"JetBrains Mono", ui-monospace, monospace'

export type FpFill = { x: number; y: number; w: number; h: number; side: 0 | 1 | 2; alpha: number; activity: number; phase: number }
export type FpOutline = { x: number; y: number; w: number; h: number; color: string; width: number }
export type FpText = { x: number; y: number; s: string; align: CanvasTextAlign; color: string; font: string }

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
  /** 可见范围最大档量（GPU 脉冲 activity 用） */
  globalMaxTotal: number
  colors: { pocMarker: string; nakedPoc: string; fpText: string; labelText: string; up: string; down: string }
  /** withAlpha 实现（避免 render 模块反向依赖 paint 的具体实现签名） */
  withAlpha: (hex: string, a: number) => string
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
  /** 最低 chip 的底边 y（footer 锚点；无档位时 -Infinity） */
  lowestBottom: number
}

/** LOD：barW 决定档位，行高不够字高 + 2 时 labels 降到 blocks（RENDERING-SPEC §4） */
export function lodOf(barW: number, rowPx: number, fontPx: number, labelsMin: number, blocksMin: number): FootprintLod {
  if (barW < blocksMin) return 'candles'
  if (barW < labelsMin || rowPx < fontPx + 2) return 'blocks'
  return 'labels'
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
const clampA = (a: number) => Math.min(1, Math.max(0.12, a))

/** 一根 bar 的 chip 列布局（纯函数） */
export function layoutFootprintBar(bar: FootprintBarInput, g: FootprintBarGeom, o: FootprintLayoutOpts): FootprintBarLayout {
  const fills: FpFill[] = []
  const outlines: FpOutline[] = []
  const texts: FpText[] = []
  const cx = g.x + g.barW / 2
  const chipX = cx - g.chipW / 2
  const { chipW, chipMin, rowPx } = g
  const pal = o.palette
  const basicAlpha = (norm: number) => clampA((0.18 + 0.72 * clamp01(norm)) * o.intensity)
  const tierAlpha = (norm: number, isPoc: boolean) => clampA((isPoc ? 0.55 : norm >= 0.7 ? 0.8 : 0.55) * o.intensity)
  const unitOf = (qty: number, price: number) => (o.volumeUnit === 'usd' ? qty * price : qty)
  const fmtUnit = (v: number) => (o.volumeUnit === 'usd' ? fmtNotional(v) : fmtCoin(v))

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
  }
  const rows: Row[] = []
  let lowestBottom = -Infinity
  for (const lv of bar.levels) {
    const total = lv.bidVolume + lv.askVolume
    if (!total) continue
    const yy = g.cellTop(lv.price)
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
    })
    if (yy + rowPx > lowestBottom) lowestBottom = yy + rowPx
  }
  if (!rows.length) return { fills, outlines, texts, lowestBottom }

  const activity = o.globalMaxTotal > 0 ? Math.min(1, barMaxTotal / o.globalMaxTotal) : 0
  const sideOf = (d: number): 0 | 1 | 2 => (d > 0 ? 1 : d < 0 ? 0 : 2)
  for (const r of rows) {
    const phase = ((Math.abs(r.price / g.tick) % 1) + 1) % 1
    const base = { y: r.y, h: r.h, activity, phase }
    const fillStart = fills.length
    if (o.shape === 'basic') {
      if (o.mode === 'bidAsk') {
        const half = chipW / 2
        fills.push({ ...base, x: chipX, w: half, side: 0, alpha: basicAlpha(r.nb) })
        fills.push({ ...base, x: chipX + half, w: chipW - half, side: 1, alpha: basicAlpha(r.na) })
      } else if (o.mode === 'delta' || o.mode === 'table') {
        // table：整格底色按 Δ 符号 + 量归一（ATAS Bid×Ask+Volume+Delta 表格）
        fills.push({ ...base, x: chipX, w: chipW, side: sideOf(r.delta), alpha: basicAlpha(r.nt) })
      } else if (o.mode === 'deltaCentered') {
        // 零线在 chip 中心，正向右负向左；basic 下宽仍随 |Δ|（否则看不出方向）
        if (r.delta !== 0) {
          const w = Math.max(chipMin / 2, r.nd * (chipW / 2))
          fills.push({ ...base, x: r.delta > 0 ? cx : cx - w, w, side: sideOf(r.delta), alpha: basicAlpha(r.nt) })
        }
      } else if (o.mode === 'trades' || o.mode === 'time') {
        fills.push({ ...base, x: chipX, w: chipW, side: o.volumeColoring === 'mono' ? 2 : sideOf(r.delta), alpha: basicAlpha(r.nx) })
      } else {
        fills.push({ ...base, x: chipX, w: chipW, side: o.volumeColoring === 'mono' ? 2 : sideOf(r.delta), alpha: basicAlpha(r.nt) })
      }
      if (r.isPoc) outlines.push({ x: chipX, y: r.y, w: chipW, h: r.h, color: o.colors.pocMarker, width: 1 })
    } else {
      if (o.mode === 'bidAsk') {
        const half = chipW / 2
        if (r.bid > 0) {
          const bw = Math.max(chipMin / 2, r.nb * half)
          fills.push({ ...base, x: cx - bw, w: bw, side: 0, alpha: tierAlpha(r.nb, r.isPoc) })
        }
        if (r.ask > 0) {
          const aw = Math.max(chipMin / 2, r.na * half)
          fills.push({ ...base, x: cx, w: aw, side: 1, alpha: tierAlpha(r.na, r.isPoc) })
        }
        if (r.isPoc) outlines.push({ x: cx - half, y: r.y, w: chipW, h: r.h, color: o.colors.pocMarker, width: 1 })
      } else if (o.mode === 'delta') {
        const w = chipMin + r.nd * (chipW - chipMin)
        fills.push({ ...base, x: cx - w / 2, w, side: sideOf(r.delta), alpha: tierAlpha(r.nt, r.isPoc) })
        if (r.isPoc) outlines.push({ x: cx - w / 2, y: r.y, w, h: r.h, color: o.colors.pocMarker, width: 1 })
      } else if (o.mode === 'deltaCentered') {
        if (r.delta !== 0) {
          const w = Math.max(chipMin / 2, r.nd * (chipW / 2))
          fills.push({ ...base, x: r.delta > 0 ? cx : cx - w, w, side: sideOf(r.delta), alpha: tierAlpha(r.nt, r.isPoc) })
        }
        if (r.isPoc) outlines.push({ x: cx - chipW / 2, y: r.y, w: chipW, h: r.h, color: o.colors.pocMarker, width: 1 })
      } else if (o.mode === 'table') {
        // 表格：整格宽用满 chipW，底色按 Δ 符号 + 三档 alpha
        fills.push({ ...base, x: chipX, w: chipW, side: sideOf(r.delta), alpha: tierAlpha(r.nt, r.isPoc) })
        if (r.isPoc) outlines.push({ x: chipX, y: r.y, w: chipW, h: r.h, color: o.colors.pocMarker, width: 1 })
      } else if (o.mode === 'trades' || o.mode === 'time') {
        const w = chipMin + r.nx * (chipW - chipMin)
        fills.push({ ...base, x: cx - w / 2, w, side: o.volumeColoring === 'mono' ? 2 : sideOf(r.delta), alpha: tierAlpha(r.nx, r.isPoc) })
        if (r.isPoc) outlines.push({ x: cx - w / 2, y: r.y, w, h: r.h, color: o.colors.pocMarker, width: 1 })
      } else {
        const w = chipMin + r.nt * (chipW - chipMin)
        fills.push({ ...base, x: cx - w / 2, w, side: o.volumeColoring === 'mono' ? 2 : sideOf(r.delta), alpha: tierAlpha(r.nt, r.isPoc) })
        if (r.isPoc) outlines.push({ x: cx - w / 2, y: r.y, w, h: r.h, color: o.colors.pocMarker, width: 1 })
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
    const fits = (s: string, avail: number) => s.length * o.fontPx * 0.62 <= avail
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
        let px = o.fontPx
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
    // footer：bar 最低 chip 下 6px，两行 `V:` / `D:`（PRD v2 §7）
    if (o.showFooter) {
      let vol = 0
      let del = 0
      for (const r of rows) {
        vol += unitOf(r.total, r.price)
        del += unitOf(r.delta, r.price)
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
  return { fills, outlines, texts, lowestBottom }
}
