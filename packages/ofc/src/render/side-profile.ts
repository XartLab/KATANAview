// render/side-profile.ts —— Side profile（CERE-332；PRD v2 footprint-panel.md §8 Display → Show profile，TapeDelta 默认关）。
//
// 停靠在图右缘的竖向 profile：引擎把绘图区右缘缩窄 profileWidthPct% × 绘图区宽（不叠在 chip 上），这一条区域
// [x0, x1) 夹在缩后的绘图区与价格轴之间，按"锚定 bar"（latest = 全部已加载 bars 的最后一根；active = 十字光标所在 bar）
// 的档位画水平条——数据与 footprint chip 同源（同一聚合视图，行顶/行高 = cellTop/cellH），纵向共用价格轴，
// 横向"独立缩放"：条长按该 bar 自身最大值归一（不与可见范围 / VRVP 比）。
//
// ATAS profile type 五选一：Volume 单色 / Delta 双色（按符号）/ Bid×Ask 左卖右买（一条里卖段在外、买段贴轴）/ Trades、Time 单色。
// POC 行画金框（VRVP_POC_GOLD 1px 描边），价值区（T6 barValueArea，与 bar 级 VA / VRVP 同口径）区间画淡底。
// 悬停 profile 行：行高亮 + 横向十字光标线 + 价格 pill + 该档数字 tooltip（复用 T8 buildCellTooltip 模型，再加 Trades / Time 行）。
//
// 与 VRVP（volume-profile.ts + layers.ts#drawVolumeProfileSidebar）的区别：VRVP 是可见范围合并、叠在绘图区右缘不缩绘图区；
// Side profile 是单 bar、独立区域。两者可同时开：VRVP 停在缩后的绘图区右缘，Side profile 在它右侧。

import type { DrawBackend } from "../draw-backend";
import { fmt, line, pricePill, withAlpha } from "../paint";
import type { VolumeUnit } from "../options";
import type { EngineTheme, FootprintLevel } from "../types";
import { VRVP_POC_GOLD } from "../volume-profile";
import type { ImbalanceMark } from "./imbalance-overlay";
import { barValueArea } from "./poc-markers";
import {
  buildCellTooltip,
  drawTooltip,
  tooltipHeight,
  TOOLTIP_W,
  type TooltipColors,
  type TooltipModel,
  type TooltipRow,
} from "./tooltip";

/** ATAS profile type：volume 总量 / delta |ask−bid| 按符号双色 / bidAsk 左卖右买 / trades 成交笔数 / time 驻留时间（ms） */
export type ProfileType = "volume" | "delta" | "bidAsk" | "trades" | "time";
export const PROFILE_TYPES: readonly ProfileType[] = [
  "volume",
  "delta",
  "bidAsk",
  "trades",
  "time",
] as const;
/** 锚定 bar：latest = 最新 bar（平移看历史时仍读当前 bar）；active = 十字光标所在 bar（指针移入 profile 区时保持上一锚点） */
export type ProfileBar = "active" | "latest";
export const PROFILE_BARS: readonly ProfileBar[] = ["latest", "active"] as const;

/** 宽度百分比（占绘图区宽）：默认 12，范围 6–20 */
export const PROFILE_WIDTH_PCT_DEFAULT = 12;
export const PROFILE_WIDTH_PCT_MIN = 6;
export const PROFILE_WIDTH_PCT_MAX = 20;
/** 区域左缘留白（条不贴分隔线）px */
export const SIDE_PROFILE_PAD = 4;
/** 条底色 alpha：普通行 / POC 行 */
export const SIDE_PROFILE_ALPHA = 0.4;
export const SIDE_PROFILE_POC_ALPHA = 0.55;
/** 价值区淡底 alpha（与 VRVP 底带同值） */
export const SIDE_PROFILE_VA_ALPHA = 0.05;
/** 悬停行高亮 alpha */
export const SIDE_PROFILE_HOVER_ALPHA = 0.08;
/** 区域右上角的 type 角标 */
export const SIDE_PROFILE_LABELS: Record<ProfileType, string> = {
  volume: "VOL",
  delta: "Δ",
  bidAsk: "B×A",
  trades: "TRD",
  time: "TIME",
};
export const SIDE_PROFILE_LABEL_FONT = "9px ui-monospace, monospace";

export function clampProfileWidthPct(pct: number | undefined): number {
  if (typeof pct !== "number" || !Number.isFinite(pct)) return PROFILE_WIDTH_PCT_DEFAULT;
  return Math.min(PROFILE_WIDTH_PCT_MAX, Math.max(PROFILE_WIDTH_PCT_MIN, pct));
}

/** 右缘保留的像素宽 = round(绘图区宽 × pct%)；绘图区随之缩窄 */
export function sideProfileWidth(plotW: number, pct: number): number {
  if (!(plotW > 0)) return 0;
  return Math.round((plotW * clampProfileWidthPct(pct)) / 100);
}

/** 条长权重：volume 总量 / delta |Δ| / bidAsk 总量（条内再按 bid:ask 分段）/ trades 笔数 / time 驻留 ms（缺省 0） */
export function profileRowValue(
  type: ProfileType,
  lv: Pick<FootprintLevel, "bidVolume" | "askVolume" | "trades" | "dwellMs">,
): number {
  switch (type) {
    case "delta":
      return Math.abs(lv.askVolume - lv.bidVolume);
    case "trades":
      return lv.trades ?? 0;
    case "time":
      return lv.dwellMs ?? 0;
    default:
      return lv.bidVolume + lv.askVolume;
  }
}

export type SideProfileRow = {
  price: number;
  /** 原档位（tooltip 用） */
  level: FootprintLevel;
  volume: number;
  bid: number;
  ask: number;
  delta: number;
  trades: number;
  dwellMs: number;
  /** 当前 type 的条长权重 */
  value: number;
  isPoc: boolean;
  isVa: boolean;
};

export type SideProfile = {
  type: ProfileType;
  /** 按价格升序；只含有量（或有笔数）的档 */
  rows: SideProfileRow[];
  /** 该 bar 自身最大权重（独立缩放的分母） */
  maxValue: number;
  pocPrice: number;
  /** 价值区上下沿（行价格）；无数据时 0 */
  vah: number;
  val: number;
  totalVolume: number;
};

export type SideProfileOptions = {
  type: ProfileType;
  /** 价值区覆盖总量百分比（1–100） */
  valueAreaPct: number;
};

const EMPTY_PROFILE = (type: ProfileType): SideProfile => ({
  type,
  rows: [],
  maxValue: 0,
  pocPrice: 0,
  vah: 0,
  val: 0,
  totalVolume: 0,
});

/**
 * 单 bar profile（纯函数）：levels = 与 chip 同源的聚合视图档位；pocPrice = 该视图 POC（找不到时取总量最大行）；
 * VA 用 T6 barValueArea（从 POC 贪心扩到 valueAreaPct%，与 bar 级 VA / VRVP 同口径）。
 */
export function buildSideProfile(
  levels: readonly FootprintLevel[],
  pocPrice: number,
  opts: SideProfileOptions,
): SideProfile {
  const type = opts.type;
  const rows: SideProfileRow[] = [];
  for (const lv of levels) {
    const volume = lv.bidVolume + lv.askVolume;
    const trades = lv.trades ?? 0;
    if (!(volume > 0) && !(trades > 0)) continue;
    rows.push({
      price: lv.price,
      level: lv,
      volume,
      bid: lv.bidVolume,
      ask: lv.askVolume,
      delta: lv.askVolume - lv.bidVolume,
      trades,
      dwellMs: lv.dwellMs ?? 0,
      value: profileRowValue(type, lv),
      isPoc: false,
      isVa: false,
    });
  }
  if (!rows.length) return EMPTY_PROFILE(type);
  rows.sort((a, b) => a.price - b.price);

  let pocIdx = rows.findIndex((r) => r.price === pocPrice);
  if (pocIdx < 0) {
    pocIdx = 0;
    for (let i = 1; i < rows.length; i++) if (rows[i].volume > rows[pocIdx].volume) pocIdx = i;
  }
  rows[pocIdx].isPoc = true;
  const poc = rows[pocIdx].price;

  const va = barValueArea(
    rows.map((r) => ({ price: r.price, total: r.volume })),
    poc,
    opts.valueAreaPct,
  );
  let maxValue = 0;
  let totalVolume = 0;
  for (const r of rows) {
    totalVolume += r.volume;
    if (r.value > maxValue) maxValue = r.value;
    if (va) r.isVa = r.price >= va.val && r.price <= va.vah;
  }
  return { type, rows, maxValue, pocPrice: poc, vah: va?.vah ?? 0, val: va?.val ?? 0, totalVolume };
}

/** 区域几何：x0 = 缩后的绘图区右缘（分隔线）/ x1 = 价格轴左缘；行顶/行高与 chip 同源 */
export type SideProfileGeom = {
  x0: number;
  x1: number;
  plotH: number;
  /** 档位价 → 行顶 y（engine computeMainView.cellTop） */
  cellTop: (price: number) => number;
  /** 行高（含 1px 行间距） */
  cellH: number;
};

/** 着色：buy / sell = 足迹色板同侧色；neutral = Δ=0；accent = trades/time；text = volume 单色 */
export type SideProfileColors = {
  buy: string;
  sell: string;
  neutral: string;
  accent: string;
  text: string;
};

export type SideProfileSegment = { x: number; w: number; color: string };
export type SideProfileRowLayout = {
  price: number;
  y: number;
  h: number;
  /** 条长（px，按 maxValue 归一） */
  bw: number;
  /** 从左到右的分段（bidAsk = [卖段, 买段]，其余一段） */
  segments: SideProfileSegment[];
  isPoc: boolean;
  isVa: boolean;
};
export type SideProfileLayout = {
  x0: number;
  x1: number;
  plotH: number;
  cellH: number;
  label: string;
  /** 价值区淡底矩形（无 VA 或不在视口内时 null） */
  va: { y: number; h: number } | null;
  /** 视口内的行（按价格升序） */
  rows: SideProfileRowLayout[];
  /** POC 金框（POC 行条长 ≥ 1px 时） */
  poc: { x: number; y: number; w: number; h: number } | null;
};

function rowColor(type: ProfileType, r: SideProfileRow, c: SideProfileColors): string {
  switch (type) {
    case "delta":
      return r.delta > 0 ? c.buy : r.delta < 0 ? c.sell : c.neutral;
    case "trades":
    case "time":
      return c.accent;
    default:
      return c.text;
  }
}

/**
 * 纯布局：条贴价格轴向左延伸，长度 = value / maxValue × (区宽 − 留白)；bidAsk 一条内卖段在左（外侧）、买段在右（贴轴），
 * 各占 bid:ask 比例；行高 = cellH − 1（与 chip 行间距一致）；视口外的行剔除。
 */
export function layoutSideProfile(
  sp: SideProfile,
  g: SideProfileGeom,
  c: SideProfileColors,
): SideProfileLayout {
  const { x0, x1, plotH, cellTop, cellH } = g;
  const rowH = Math.max(1, cellH - 1);
  const maxLen = x1 - x0 - SIDE_PROFILE_PAD - 1;
  const out: SideProfileLayout = {
    x0,
    x1,
    plotH,
    cellH,
    label: SIDE_PROFILE_LABELS[sp.type],
    va: null,
    rows: [],
    poc: null,
  };
  if (!sp.rows.length) return out;

  if (sp.vah >= sp.val && sp.totalVolume > 0) {
    const top = Math.max(0, cellTop(sp.vah));
    const bot = Math.min(plotH, cellTop(sp.val) + cellH);
    if (bot > top) out.va = { y: top, h: bot - top };
  }

  for (const r of sp.rows) {
    const y = cellTop(r.price);
    if (!Number.isFinite(y) || y + rowH < 0 || y > plotH) continue;
    const bw = maxLen > 0 && sp.maxValue > 0 ? Math.round((r.value / sp.maxValue) * maxLen) : 0;
    const alpha = r.isPoc ? SIDE_PROFILE_POC_ALPHA : SIDE_PROFILE_ALPHA;
    const segments: SideProfileSegment[] = [];
    if (bw >= 1) {
      if (sp.type === "bidAsk") {
        const sellW = r.volume > 0 ? Math.round((r.bid / r.volume) * bw) : 0;
        const buyW = bw - sellW;
        if (sellW > 0) segments.push({ x: x1 - bw, w: sellW, color: withAlpha(c.sell, alpha) });
        if (buyW > 0) segments.push({ x: x1 - buyW, w: buyW, color: withAlpha(c.buy, alpha) });
      } else {
        segments.push({ x: x1 - bw, w: bw, color: withAlpha(rowColor(sp.type, r, c), alpha) });
      }
    }
    const row: SideProfileRowLayout = {
      price: r.price,
      y,
      h: rowH,
      bw,
      segments,
      isPoc: r.isPoc,
      isVa: r.isVa,
    };
    out.rows.push(row);
    if (r.isPoc && bw >= 1) out.poc = { x: x1 - bw, y, w: bw, h: rowH };
  }
  return out;
}

/** 画 profile：分隔线 → 价值区淡底 → 行条 → POC 金框 → 右上角 type 角标 */
export function drawSideProfile(ctx: DrawBackend, L: SideProfileLayout, t: EngineTheme) {
  ctx.strokeStyle = withAlpha(t.grid, 0.9);
  ctx.lineWidth = 1;
  ctx.setLineDash([]);
  line(ctx, L.x0 + 0.5, 0, L.x0 + 0.5, L.plotH);
  if (L.va) {
    ctx.fillStyle = withAlpha(t.text, SIDE_PROFILE_VA_ALPHA);
    ctx.fillRect(L.x0 + 1, L.va.y, L.x1 - L.x0 - 1, L.va.h);
  }
  for (const r of L.rows) {
    for (const s of r.segments) {
      ctx.fillStyle = s.color;
      ctx.fillRect(s.x, r.y, s.w, r.h);
    }
  }
  if (L.poc) {
    ctx.strokeStyle = VRVP_POC_GOLD;
    ctx.lineWidth = 1;
    ctx.strokeRect(
      L.poc.x + 0.5,
      L.poc.y + 0.5,
      Math.max(1, L.poc.w - 1),
      Math.max(1, L.poc.h - 1),
    );
  }
  ctx.font = SIDE_PROFILE_LABEL_FONT;
  ctx.fillStyle = t.labelText;
  ctx.textAlign = "right";
  ctx.textBaseline = "top";
  ctx.fillText(L.label, L.x1 - 4, 4);
}

/** 指针 y 落在哪一行（视口内行；行区间 [y, y + cellH)，含行间距） */
export function sideProfileRowAt(L: SideProfileLayout, yPx: number): SideProfileRowLayout | null {
  for (const r of L.rows) if (yPx >= r.y && yPx < r.y + L.cellH) return r;
  return null;
}

export type SideProfileTooltipInput = {
  /** 锚定 bar 的全局下标（标题 `Profile · Bar #n`） */
  barIdx: number;
  tick: number;
  volumeUnit: VolumeUnit;
  imbalance?: ImbalanceMark;
  colors: TooltipColors;
};

/** 行 tooltip：T8 cell 六行版（Price level / Bid / Ask / Delta / Imbalance ratio / Aggressor side）+ 档位有 trades / dwellMs 时追加一行 */
export function sideProfileTooltip(row: SideProfileRow, i: SideProfileTooltipInput): TooltipModel {
  const m = buildCellTooltip({
    price: row.price,
    level: row.level,
    tick: i.tick,
    volumeUnit: i.volumeUnit,
    imbalance: i.imbalance,
    colors: i.colors,
  });
  const sections = [...m.sections];
  const lv = row.level;
  if (lv.trades !== undefined || lv.dwellMs !== undefined) {
    const extra: TooltipRow[] = [
      {
        kind: "text",
        text: `Trades ${lv.trades === undefined ? "—" : String(lv.trades)}  Time ${lv.dwellMs === undefined ? "—" : `${(lv.dwellMs / 1000).toFixed(1)}s`}`,
      },
    ];
    sections.push(extra);
  }
  return { title: `Profile · Bar #${i.barIdx}`, sections };
}

export type SideProfileHoverInput = {
  hover: { x: number; y: number };
  row: SideProfileRowLayout;
  model: TooltipModel;
  /** 指针价格（pill 文案用 fmt(price, tick)） */
  price: number;
  tick: number;
  t: EngineTheme;
  colors: TooltipColors;
};

/** 悬停 profile 行：行高亮 → 横向十字光标线（贯穿绘图区到轴）+ 价格 pill → tooltip 停在 profile 左侧 */
export function drawSideProfileHover(
  ctx: DrawBackend,
  L: SideProfileLayout,
  h: SideProfileHoverInput,
) {
  const { hover, row, model, t, colors } = h;
  ctx.fillStyle = withAlpha(t.text, SIDE_PROFILE_HOVER_ALPHA);
  ctx.fillRect(L.x0 + 1, row.y, L.x1 - L.x0 - 1, row.h);
  ctx.strokeStyle = withAlpha(t.text, 0.55);
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 3]);
  line(ctx, 0, hover.y + 0.5, L.x1, hover.y + 0.5);
  ctx.setLineDash([]);
  pricePill(ctx, L.x1, hover.y, fmt(h.price, h.tick), t.text, t.bg);
  const th = tooltipHeight(model);
  drawTooltip(
    ctx,
    model,
    Math.max(4, L.x0 - TOOLTIP_W - 8),
    Math.max(4, Math.min(hover.y - 54, L.plotH - th - 4)),
    t,
    colors,
  );
}
