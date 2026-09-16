// render/tooltip.ts —— 两级 tooltip（CERE-336，PRD v2 footprint-panel.md §10）。
//
//   bar tooltip（TapeDelta advanced-01.png 右下角版式）：
//     `Bar #n · HH:MM` / `LEVEL @ 价  x% of bar` / `Bid  Ask  Δ (+%)` / `Volume` / `Delta (+%)` + Buy/Sell 比例条 /
//     `POC 价 量` / `Max Δ 值 @ 价` / `Levels n` / ATAS 加 `Trades` `Time` `VAH VAL` `POC Naked|Filled` / `SIGNALS` 列表
//   cell tooltip（指针在 chip 内且按住 Alt，或设置 tooltipMode = 'cell'）：
//     Price level / Bid volume / Ask volume / Delta / Imbalance ratio / Aggressor side 六行简版
//
// 纯函数 buildBarTooltip / buildCellTooltip 产出 TooltipModel（标题 + 分段 + 比例条），drawTooltip 负责画：
// 宽 260px、行高 14、分段间 1px 分隔线、`#0d0d0d` 底 alpha 0.92、`#262635` 边。数字单位随 volumeUnit（USD 名义 / Coin）。

import type { DrawBackend } from "../draw-backend";
import type { VolumeUnit } from "../options";
import { fmt, fmtCoin, fmtNotional, withAlpha } from "../paint";
import type { Signal } from "../signals";
import type { EngineTheme, FootprintLevel, NPocStatus } from "../types";
import type { ImbalanceMark } from "./imbalance-overlay";
import { barValueArea } from "./poc-markers";

export const TOOLTIP_W = 260;
export const TOOLTIP_ROW_H = 14;
export const TOOLTIP_TITLE_H = 16;
export const TOOLTIP_PAD = 8;
export const TOOLTIP_SECTION_GAP = 5;
export const TOOLTIP_RATIO_W = 120;
export const TOOLTIP_RATIO_H = 6;
export const TOOLTIP_BG = "#0d0d0d";
export const TOOLTIP_BG_ALPHA = 0.92;
export const TOOLTIP_BORDER = "#262635";
export const TOOLTIP_FONT = "10px ui-monospace, monospace";
export const TOOLTIP_TITLE_FONT = "bold 11px ui-monospace, monospace";

export type TooltipMode = "bar" | "cell";
export const TOOLTIP_MODES: readonly TooltipMode[] = ["bar", "cell"] as const;

export type TooltipRow =
  | { kind: "text"; text: string; color?: string; dim?: boolean }
  /** Buy/Sell 比例条：左侧文字 + 右侧 120px 双色条（buyPct + sellPct = 100） */
  | { kind: "ratio"; label: string; buyPct: number; sellPct: number };

export type TooltipModel = {
  /** 空串 = 不画标题行 */
  title: string;
  sections: TooltipRow[][];
};

export type TooltipColors = { buy: string; sell: string };

export type BarTooltipInput = {
  /** 全局 bar 序号（bars 数组下标） */
  barIdx: number;
  barTime: number;
  /** 当前聚合视图下的档位（与 chip 同源） */
  levels: readonly FootprintLevel[];
  pocPrice: number;
  pocVolume: number;
  /** bar 总笔数（缺省 = 数据源未提供 → `—`） */
  trades?: number;
  /** 指针所在档（无则不画 LEVEL 段） */
  level?: FootprintLevel;
  tick: number;
  volumeUnit: VolumeUnit;
  /** bar 级 Value Area 百分比（与 VRVP / POC 组共用 valueAreaPct） */
  valueAreaPct: number;
  /** Naked POC 状态（showNakedPoc 关时缺省 → 不画该行） */
  npoc?: { status: NPocStatus; filledAt?: number };
  /** 本 bar 的信号（信号面板同款 detail） */
  signals?: readonly Signal[];
  colors: TooltipColors;
  /** HH:MM 文案（缺省本地时区） */
  timeLabel?: (ts: number) => string;
};

export type CellTooltipInput = {
  price: number;
  level: FootprintLevel;
  tick: number;
  volumeUnit: VolumeUnit;
  imbalance?: ImbalanceMark;
  colors: TooltipColors;
};

const hhmm = (ts: number) => {
  const d = new Date(ts * 1000);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

/** 百分比：1 位小数、带符号（0 → `0.0%`） */
export function fmtPct(v: number, signed = true): string {
  if (!Number.isFinite(v)) return "—";
  const s = v.toFixed(1);
  return signed && v > 0 ? `+${s}%` : `${s}%`;
}

function unitFmt(volumeUnit: VolumeUnit) {
  const unitOf = (qty: number, price: number) => (volumeUnit === "usd" ? qty * price : qty);
  const f = (v: number) => (volumeUnit === "usd" ? fmtNotional(v) : fmtCoin(v));
  const signed = (v: number) => (v > 0 ? `+${f(v)}` : v < 0 ? `-${f(-v)}` : f(0));
  return { unitOf, f, signed };
}

const sideColor = (delta: number, c: TooltipColors) =>
  delta > 0 ? c.buy : delta < 0 ? c.sell : undefined;

/** bar tooltip 模型（TapeDelta 版式 + ATAS 字段） */
export function buildBarTooltip(i: BarTooltipInput): TooltipModel {
  const { unitOf, f, signed } = unitFmt(i.volumeUnit);
  const tl = i.timeLabel ?? hhmm;
  const rows = i.levels.filter((l) => l.bidVolume + l.askVolume > 0);
  let bid = 0;
  let ask = 0;
  let maxAbs: FootprintLevel | null = null;
  let dwell: number | undefined;
  let tradesSum = 0;
  let anyTrades = false;
  for (const l of rows) {
    bid += unitOf(l.bidVolume, l.price);
    ask += unitOf(l.askVolume, l.price);
    const d = Math.abs(l.askVolume - l.bidVolume);
    if (!maxAbs || d > Math.abs(maxAbs.askVolume - maxAbs.bidVolume)) maxAbs = l;
    if (l.dwellMs !== undefined) dwell = Math.max(dwell ?? 0, l.dwellMs);
    if (l.trades !== undefined) {
      anyTrades = true;
      tradesSum += l.trades;
    }
  }
  const total = bid + ask;
  const delta = ask - bid;
  const sections: TooltipRow[][] = [];

  // LEVEL 段：指针所在档
  if (i.level) {
    const lv = i.level;
    const lt = unitOf(lv.bidVolume + lv.askVolume, lv.price);
    const ld = unitOf(lv.askVolume - lv.bidVolume, lv.price);
    sections.push([
      {
        kind: "text",
        text: `LEVEL @ ${fmt(lv.price, i.tick)}  ${fmtPct(total > 0 ? (lt / total) * 100 : 0, false)} of bar`,
        dim: true,
      },
      {
        kind: "text",
        text: `Bid ${f(unitOf(lv.bidVolume, lv.price))}  Ask ${f(unitOf(lv.askVolume, lv.price))}  Δ ${signed(ld)} (${fmtPct(lt > 0 ? (ld / lt) * 100 : 0)})`,
        color: sideColor(ld, i.colors),
      },
    ]);
  }

  // bar 段
  const buyPct = total > 0 ? Math.round((ask / total) * 100) : 50;
  const bar: TooltipRow[] = [
    { kind: "text", text: `Volume ${f(total)}` },
    {
      kind: "text",
      text: `Delta ${signed(delta)} (${fmtPct(total > 0 ? (delta / total) * 100 : 0)})`,
      color: sideColor(delta, i.colors),
    },
    {
      kind: "ratio",
      label: `Buy ${buyPct}%  Sell ${100 - buyPct}%`,
      buyPct,
      sellPct: 100 - buyPct,
    },
    { kind: "text", text: `POC ${fmt(i.pocPrice, i.tick)}  ${f(unitOf(i.pocVolume, i.pocPrice))}` },
  ];
  if (maxAbs) {
    const md = unitOf(maxAbs.askVolume - maxAbs.bidVolume, maxAbs.price);
    bar.push({
      kind: "text",
      text: `Max Δ ${signed(md)} @ ${fmt(maxAbs.price, i.tick)}`,
      color: sideColor(md, i.colors),
    });
  }
  bar.push({ kind: "text", text: `Levels ${rows.length}` });
  sections.push(bar);

  // ATAS 段：Trades / Time（CERE-328）、VAH / VAL（CERE-331）、Naked / Filled
  const trades = i.trades ?? (anyTrades ? tradesSum : undefined);
  const atas: TooltipRow[] = [
    {
      kind: "text",
      text: `Trades ${trades === undefined ? "—" : String(trades)}  Time ${dwell === undefined ? "—" : `${(dwell / 1000).toFixed(1)}s`}`,
    },
  ];
  const va = barValueArea(
    rows.map((l) => ({ price: l.price, total: l.bidVolume + l.askVolume })),
    i.pocPrice,
    i.valueAreaPct,
  );
  if (va)
    atas.push({ kind: "text", text: `VAH ${fmt(va.vah, i.tick)}  VAL ${fmt(va.val, i.tick)}` });
  if (i.npoc) {
    const status = i.npoc.status === "naked" ? "Naked" : "Filled";
    atas.push({
      kind: "text",
      text: `POC ${status}${i.npoc.status === "filled" && i.npoc.filledAt ? `  filled at ${tl(i.npoc.filledAt)}` : ""}`,
      color: i.npoc.status === "naked" ? "#ff9800" : undefined,
    });
  }
  sections.push(atas);

  // SIGNALS 段：无信号不画
  if (i.signals && i.signals.length) {
    const sig: TooltipRow[] = [{ kind: "text", text: "SIGNALS", dim: true }];
    for (const s of i.signals) {
      const up = s.side === "buy" || s.side === "bull";
      const down = s.side === "sell" || s.side === "bear";
      const arrow = up ? "▲" : down ? "▼" : "•";
      sig.push({
        kind: "text",
        text: `${arrow} ${s.kind} ${s.detail}  ${fmt(s.price, i.tick)}`,
        color: up ? i.colors.buy : down ? i.colors.sell : undefined,
      });
    }
    sections.push(sig);
  }

  return { title: `Bar #${i.barIdx} · ${tl(i.barTime)}`, sections };
}

/** cell tooltip 模型（TapeDelta "Hover chip" 六字段） */
export function buildCellTooltip(i: CellTooltipInput): TooltipModel {
  const { unitOf, f, signed } = unitFmt(i.volumeUnit);
  const lv = i.level;
  const d = unitOf(lv.askVolume - lv.bidVolume, lv.price);
  const aggressor =
    lv.askVolume > lv.bidVolume ? "Buy" : lv.bidVolume > lv.askVolume ? "Sell" : "Balanced";
  const imb = i.imbalance;
  const rows: TooltipRow[] = [
    { kind: "text", text: `Price level ${fmt(i.price, i.tick)}` },
    { kind: "text", text: `Bid volume ${f(unitOf(lv.bidVolume, lv.price))}`, color: i.colors.sell },
    { kind: "text", text: `Ask volume ${f(unitOf(lv.askVolume, lv.price))}`, color: i.colors.buy },
    { kind: "text", text: `Delta ${signed(d)}`, color: sideColor(d, i.colors) },
    {
      kind: "text",
      text: imb
        ? `Imbalance ratio ${imb.ratio.toFixed(1)}× ${imb.side === "buy" ? "Buy" : "Sell"}${imb.isStacked ? " (stacked)" : ""}`
        : "Imbalance ratio —",
      color: imb ? (imb.side === "buy" ? i.colors.buy : i.colors.sell) : undefined,
      dim: !imb,
    },
    {
      kind: "text",
      text: `Aggressor side ${aggressor}`,
      color: aggressor === "Buy" ? i.colors.buy : aggressor === "Sell" ? i.colors.sell : undefined,
    },
  ];
  return { title: "", sections: [rows] };
}

/** 盒子高度（定位用） */
export function tooltipHeight(m: TooltipModel): number {
  let h = TOOLTIP_PAD * 2 + (m.title ? TOOLTIP_TITLE_H : 0);
  m.sections.forEach((s, k) => {
    h += s.length * TOOLTIP_ROW_H;
    if (k > 0) h += TOOLTIP_SECTION_GAP * 2 + 1;
  });
  return h;
}

/** 画 tooltip：宽 260（width 可覆盖——热图 Magnifier 按文本自适应）、行高 14、分段 1px 分隔线、#0d0d0d 底 alpha 0.92、#262635 边 */
export function drawTooltip(
  ctx: DrawBackend,
  m: TooltipModel,
  x: number,
  y: number,
  t: EngineTheme,
  colors: TooltipColors,
  width = TOOLTIP_W,
) {
  const w = width;
  const h = tooltipHeight(m);
  ctx.fillStyle = withAlpha(TOOLTIP_BG, TOOLTIP_BG_ALPHA);
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = TOOLTIP_BORDER;
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  let cy = y + TOOLTIP_PAD;
  if (m.title) {
    ctx.font = TOOLTIP_TITLE_FONT;
    ctx.fillStyle = t.text;
    ctx.fillText(m.title, x + TOOLTIP_PAD, cy + 1);
    cy += TOOLTIP_TITLE_H;
  }
  ctx.font = TOOLTIP_FONT;
  m.sections.forEach((rows, k) => {
    if (k > 0) {
      cy += TOOLTIP_SECTION_GAP;
      ctx.fillStyle = TOOLTIP_BORDER;
      ctx.fillRect(x + TOOLTIP_PAD, cy, w - TOOLTIP_PAD * 2, 1);
      cy += 1 + TOOLTIP_SECTION_GAP;
    }
    for (const r of rows) {
      if (r.kind === "ratio") {
        ctx.fillStyle = t.labelText;
        ctx.fillText(r.label, x + TOOLTIP_PAD, cy + 2);
        const bx = x + w - TOOLTIP_PAD - TOOLTIP_RATIO_W;
        const by = cy + (TOOLTIP_ROW_H - TOOLTIP_RATIO_H) / 2;
        const bw = (r.buyPct / 100) * TOOLTIP_RATIO_W;
        ctx.fillStyle = colors.buy;
        ctx.fillRect(bx, by, bw, TOOLTIP_RATIO_H);
        ctx.fillStyle = colors.sell;
        ctx.fillRect(bx + bw, by, TOOLTIP_RATIO_W - bw, TOOLTIP_RATIO_H);
      } else {
        ctx.fillStyle = r.color ?? (r.dim ? t.labelText : t.text);
        ctx.fillText(r.text, x + TOOLTIP_PAD, cy + 2);
      }
      cy += TOOLTIP_ROW_H;
    }
  });
}
