// render/signal-labels.ts —— 六种信号标签的画法（CERE-337；PRD signal-markers.md v2 §2，TapeDelta advanced-01.png）。
// 纯布局函数 + 一个薄绘制函数，不读引擎状态：
//
//   共同：9px 等宽大写标签（ABS / IMB / DIV / EXH / UA / HVN）贴在触发位旁，100% 不透明，不画大面积区域。
//   ABS：极值端 chip 外 1px 描边（看跌 = 高端、卖色；看涨 = 低端、买色）+ `ABS` 在该行 chip 右侧
//   IMB：堆叠区间中心一个 4px 圆点 + `IMB`（买在 chip 右缘、卖在左缘；让开 Stack Bracket 的臂长）
//   DIV：bar 底一个实心三角 ▲（看涨）/ ▼（看跌），金色 #E4B33D，`DIV` 在三角下——footer 开时叠在 footer 块之下
//   EXH：看跌在 bar 顶、看涨在 bar 底一个 6px 圆环（紫 #B388FF）+ `EXH`
//   UA ：极值档 chip 右侧一段短横 + `UA`
//   HVN：POC 行 chip 右侧 `HVN` 文字（无色块）
//
// 同一行右侧 / 左侧多枚标签按出现顺序向外排开；bar 顶 / bar 底多枚按出现顺序向外叠。
// 只在 labels LOD 画（与 Stack Bracket 同档，RENDERING-SPEC §4）。每种信号独立开关只影响这里，检测与 tooltip 不受影响。

import type { DrawBackend } from "../draw-backend";
import type { Signal, SignalKind } from "../signals";
import { BRACKET_ARM, BRACKET_GAP } from "./imbalance-overlay";

export const SIGNAL_LABEL_FONT_PX = 9;
export const SIGNAL_LABEL_FONT = `${SIGNAL_LABEL_FONT_PX}px "JetBrains Mono", ui-monospace, monospace`;
/** 估算字宽（与 footprint-layout 的 fits() 同口径：0.62 × 字号） */
export const SIGNAL_LABEL_CHAR_W = SIGNAL_LABEL_FONT_PX * 0.62;
/** 标签与符号 / 相邻标签之间的间隙 */
export const SIGNAL_LABEL_GAP = 3;
/** chip 列边缘到第一枚侧标签的距离：让开 Stack Bracket（gap 2 + arm 4）再留 2px（barW 80 / chipW 60 时恰好还在本 bar 列内） */
export const SIGNAL_SIDE_OFFSET = BRACKET_GAP + BRACKET_ARM + 2;
/** IMB 圆点半径（4px 圆点）/ EXH 圆环半径（6px 圆环）/ DIV 三角半宽 / UA 短横长度 */
export const SIGNAL_IMB_DOT_R = 2;
export const SIGNAL_EXH_RING_R = 3;
export const SIGNAL_DIV_TRI_R = 4;
export const SIGNAL_UA_DASH = 6;
/** bar 顶 / 底叠放的行距 */
export const SIGNAL_STACK_GAP = 2;
/** footer 块高度（chip 底 + 6px 间隙 + `V:` / `D:` 两行 10px）：DIV / 看涨 EXH 从 footer 之下开始叠 */
export const SIGNAL_FOOTER_H = 28;
export const SIGNAL_DIV_GOLD = "#E4B33D";
export const SIGNAL_EXH_PURPLE = "#B388FF";

/** 六种信号的独立开关（PRD footprint-panel.md §11 Display → signals.{abs,imb,div,exh,ua,hvn}，默认全开） */
export type SignalMarkerToggles = {
  abs: boolean;
  imb: boolean;
  div: boolean;
  exh: boolean;
  ua: boolean;
  hvn: boolean;
};
export const SIGNAL_MARKER_KEYS: readonly (keyof SignalMarkerToggles)[] = [
  "abs",
  "imb",
  "div",
  "exh",
  "ua",
  "hvn",
] as const;
export const DEFAULT_SIGNAL_MARKERS: SignalMarkerToggles = {
  abs: true,
  imb: true,
  div: true,
  exh: true,
  ua: true,
  hvn: true,
};

/** 信号种类 → 开关键（CS 不归六开关管） */
export function signalMarkerKey(kind: SignalKind): keyof SignalMarkerToggles | null {
  switch (kind) {
    case "ABS":
      return "abs";
    case "IMB":
      return "imb";
    case "DIV":
      return "div";
    case "EXH":
      return "exh";
    case "UA":
      return "ua";
    case "HVN":
      return "hvn";
    default:
      return null;
  }
}

/** 合并开关：只有布尔值覆盖 */
export function mergeSignalMarkers(
  base: SignalMarkerToggles,
  patch: Partial<SignalMarkerToggles> | undefined,
): SignalMarkerToggles {
  const out = { ...base };
  if (!patch || typeof patch !== "object") return out;
  for (const k of SIGNAL_MARKER_KEYS)
    if (typeof patch[k] === "boolean") out[k] = patch[k] as boolean;
  return out;
}

export type SignalMark =
  | { kind: "text"; s: string; x: number; y: number; align: CanvasTextAlign; color: string }
  | { kind: "outline"; x: number; y: number; w: number; h: number; color: string }
  | { kind: "dot"; x: number; y: number; r: number; color: string }
  | { kind: "ring"; x: number; y: number; r: number; color: string }
  | { kind: "triangle"; x: number; y: number; up: boolean; r: number; color: string }
  | { kind: "dash"; x1: number; x2: number; y: number; color: string };

export type SignalLabelGeom = {
  /** chip 列左缘 x 与列宽 */
  chipX: number;
  chipW: number;
  /** 行高（chip 高） */
  rowPx: number;
  /** 档位价 → chip 顶边 y；原始价 → 聚合桶价 */
  cellTop: (price: number) => number;
  snap: (price: number) => number;
  /** bar 最高档 chip 顶边 / 最低档 chip 底边 */
  topY: number;
  bottomY: number;
  /** footer 底边（无 footer 时 = bottomY）：bar 底标签从这里向下叠 */
  footerBottom: number;
};

export type SignalLabelColors = {
  /** footprint 色板买 / 卖色（ABS 描边与 IMB 圆点 / 文字） */
  buy: string;
  sell: string;
  div: string;
  exh: string;
  ua: string;
  hvn: string;
};

/** 标签宽度估算 */
export function signalLabelWidth(s: string): number {
  return s.length * SIGNAL_LABEL_CHAR_W;
}

/**
 * 一根 bar 上全部信号 → 待画元素。同一行右 / 左侧的标签按信号顺序向外排；bar 顶 / 底按顺序向外叠。
 * 关掉的种类直接跳过（检测与 tooltip 不受影响）；CS 命中由 render/cluster-search.ts 高亮，这里不画。
 */
export function layoutSignalLabels(
  signals: readonly Signal[],
  g: SignalLabelGeom,
  c: SignalLabelColors,
  toggles: SignalMarkerToggles = DEFAULT_SIGNAL_MARKERS,
): SignalMark[] {
  const marks: SignalMark[] = [];
  if (!signals.length) return marks;
  const cx = g.chipX + g.chipW / 2;
  const rowTop = (price: number) => g.cellTop(g.snap(price));
  const rowCenter = (price: number) => rowTop(price) + g.rowPx / 2;
  // 行内游标：右侧向右排、左侧向左排（键 = 行中心 y 取整）
  const rightX = new Map<number, number>();
  const leftX = new Map<number, number>();
  const takeRight = (cy: number, w: number): number => {
    const k = Math.round(cy);
    const x = rightX.get(k) ?? g.chipX + g.chipW + SIGNAL_SIDE_OFFSET;
    rightX.set(k, x + w + SIGNAL_LABEL_GAP);
    return x;
  };
  const takeLeft = (cy: number, w: number): number => {
    const k = Math.round(cy);
    const x = leftX.get(k) ?? g.chipX - SIGNAL_SIDE_OFFSET;
    leftX.set(k, x - w - SIGNAL_LABEL_GAP);
    return x;
  };
  // bar 顶向上叠 / bar 底向下叠
  let topCursor = g.topY - SIGNAL_STACK_GAP;
  let bottomCursor = g.footerBottom + SIGNAL_STACK_GAP;
  const text = (
    s: string,
    x: number,
    y: number,
    align: CanvasTextAlign,
    color: string,
  ): SignalMark => ({ kind: "text", s, x, y, align, color });

  for (const s of signals) {
    const key = signalMarkerKey(s.kind);
    if (!key || !toggles[key]) continue;
    switch (s.kind) {
      case "ABS": {
        const bear = s.side === "bear";
        const color = bear ? c.sell : c.buy;
        const top = rowTop(s.price);
        marks.push({
          kind: "outline",
          x: g.chipX - 1,
          y: top - 1,
          w: g.chipW + 2,
          h: g.rowPx + 2,
          color,
        });
        const cy = top + g.rowPx / 2;
        marks.push(text("ABS", takeRight(cy, signalLabelWidth("ABS")), cy, "left", color));
        break;
      }
      case "IMB": {
        const buy = s.side === "buy";
        const color = buy ? c.buy : c.sell;
        const hi = s.priceHi ?? s.price;
        const lo = s.priceLo ?? s.price;
        const cy = (rowTop(hi) + rowTop(lo) + g.rowPx) / 2;
        const w = SIGNAL_IMB_DOT_R * 2 + SIGNAL_LABEL_GAP + signalLabelWidth("IMB");
        if (buy) {
          const x = takeRight(cy, w);
          marks.push({ kind: "dot", x: x + SIGNAL_IMB_DOT_R, y: cy, r: SIGNAL_IMB_DOT_R, color });
          marks.push(text("IMB", x + SIGNAL_IMB_DOT_R * 2 + SIGNAL_LABEL_GAP, cy, "left", color));
        } else {
          const x = takeLeft(cy, w);
          marks.push({ kind: "dot", x: x - SIGNAL_IMB_DOT_R, y: cy, r: SIGNAL_IMB_DOT_R, color });
          marks.push(text("IMB", x - SIGNAL_IMB_DOT_R * 2 - SIGNAL_LABEL_GAP, cy, "right", color));
        }
        break;
      }
      case "DIV": {
        const up = s.side === "bull";
        const ty = bottomCursor + SIGNAL_DIV_TRI_R;
        marks.push({ kind: "triangle", x: cx, y: ty, up, r: SIGNAL_DIV_TRI_R, color: c.div });
        const ly = ty + SIGNAL_DIV_TRI_R + SIGNAL_LABEL_GAP + SIGNAL_LABEL_FONT_PX / 2;
        marks.push(text("DIV", cx, ly, "center", c.div));
        bottomCursor = ly + SIGNAL_LABEL_FONT_PX / 2 + SIGNAL_STACK_GAP;
        break;
      }
      case "EXH": {
        if (s.side === "bear") {
          const ry = topCursor - SIGNAL_EXH_RING_R;
          marks.push({ kind: "ring", x: cx, y: ry, r: SIGNAL_EXH_RING_R, color: c.exh });
          const ly = ry - SIGNAL_EXH_RING_R - SIGNAL_LABEL_GAP - SIGNAL_LABEL_FONT_PX / 2;
          marks.push(text("EXH", cx, ly, "center", c.exh));
          topCursor = ly - SIGNAL_LABEL_FONT_PX / 2 - SIGNAL_STACK_GAP;
        } else {
          const ry = bottomCursor + SIGNAL_EXH_RING_R;
          marks.push({ kind: "ring", x: cx, y: ry, r: SIGNAL_EXH_RING_R, color: c.exh });
          const ly = ry + SIGNAL_EXH_RING_R + SIGNAL_LABEL_GAP + SIGNAL_LABEL_FONT_PX / 2;
          marks.push(text("EXH", cx, ly, "center", c.exh));
          bottomCursor = ly + SIGNAL_LABEL_FONT_PX / 2 + SIGNAL_STACK_GAP;
        }
        break;
      }
      case "UA": {
        const cy = rowCenter(s.price);
        const x = takeRight(cy, SIGNAL_UA_DASH + SIGNAL_LABEL_GAP + signalLabelWidth("UA"));
        marks.push({ kind: "dash", x1: x, x2: x + SIGNAL_UA_DASH, y: cy, color: c.ua });
        marks.push(text("UA", x + SIGNAL_UA_DASH + SIGNAL_LABEL_GAP, cy, "left", c.ua));
        break;
      }
      case "HVN": {
        const cy = rowCenter(s.price);
        marks.push(text("HVN", takeRight(cy, signalLabelWidth("HVN")), cy, "left", c.hvn));
        break;
      }
      default:
        break;
    }
  }
  return marks;
}

/** 提交标签：文字 9px 等宽、middle 基线；描边 1px；圆点实心；圆环 1px；三角实心；短横 1px */
export function drawSignalMarks(ctx: DrawBackend, marks: readonly SignalMark[]) {
  if (!marks.length) return;
  ctx.lineWidth = 1;
  ctx.font = SIGNAL_LABEL_FONT;
  ctx.textBaseline = "middle";
  for (const m of marks) {
    switch (m.kind) {
      case "text":
        ctx.fillStyle = m.color;
        ctx.textAlign = m.align;
        ctx.fillText(m.s, m.x, m.y);
        break;
      case "outline":
        ctx.strokeStyle = m.color;
        ctx.strokeRect(m.x + 0.5, m.y + 0.5, Math.max(1, m.w - 1), Math.max(1, m.h - 1));
        break;
      case "dot":
        ctx.fillStyle = m.color;
        ctx.beginPath();
        ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
        ctx.fill();
        break;
      case "ring":
        ctx.strokeStyle = m.color;
        ctx.beginPath();
        ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
        ctx.stroke();
        break;
      case "triangle":
        ctx.fillStyle = m.color;
        ctx.beginPath();
        if (m.up) {
          ctx.moveTo(m.x, m.y - m.r);
          ctx.lineTo(m.x - m.r, m.y + m.r);
          ctx.lineTo(m.x + m.r, m.y + m.r);
        } else {
          ctx.moveTo(m.x, m.y + m.r);
          ctx.lineTo(m.x - m.r, m.y - m.r);
          ctx.lineTo(m.x + m.r, m.y - m.r);
        }
        ctx.closePath();
        ctx.fill();
        break;
      case "dash":
        ctx.strokeStyle = m.color;
        ctx.beginPath();
        ctx.moveTo(m.x1, Math.round(m.y) + 0.5);
        ctx.lineTo(m.x2, Math.round(m.y) + 0.5);
        ctx.stroke();
        break;
    }
  }
}
