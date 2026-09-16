// render/statistic-row.ts —— 底部统计行（CERE-345；ATAS Cluster Statistic = TapeDelta 首页图底部表格）。
//
// 主图正下方的 `stats` 子面板：每根可见 bar 一列（x 与主图 xAt 对齐），每个勾选的指标一行（行高 18px），
// 单元格 10px 等宽白字，底色按该行在可见范围内的归一值做渐变（正负指标买/卖双色，正量指标单色，价格行不着色）。
// 面板高度 = 行数 × 18 + 标题 20；分隔手柄可拖（拖动逻辑在 engine 指针事件里）、点标题折叠（只留标题）。
// 本文件全部是纯函数 + 一个只依赖传入参数的绘制入口，不读引擎状态，便于单测（statistic-row.test.ts）。
// bar 底 `V:/D:` footer（render/footprint-layout.ts）是"最小统计"，与本面板互相独立。

import type { DrawBackend } from "../draw-backend";
import type { VolumeUnit } from "../options";
import { fmt, fmtCoin, fmtNotional, fmtSigned, withAlpha } from "../paint";
import type { EngineTheme, FootprintBar } from "../types";
import { sessionStartOf } from "../volume-profile";
import type { OfcPane } from "./panes";

/** 行高 / 标题高（px） */
export const STAT_ROW_H = 18;
export const STAT_TITLE_H = 20;
/** 拖动分隔手柄时行高的上下限：低于下限的行被裁掉，高于上限不再拉伸 */
export const STAT_ROW_MIN_H = 12;
export const STAT_ROW_MAX_H = 28;
/** 单元格底色 alpha 区间（归一值 0 → 1） */
export const STAT_ALPHA_MIN = 0.08;
export const STAT_ALPHA_MAX = 0.62;
export const STAT_CELL_FONT_PX = 10;
export const STAT_CELL_FONT = `${STAT_CELL_FONT_PX}px "JetBrains Mono", ui-monospace, monospace`;
export const STAT_LABEL_FONT = '9px "JetBrains Mono", ui-monospace, monospace';
export const STAT_TITLE = "STATISTIC";

/** 十二个可勾选指标（规范顺序 = 设置抽屉 / 面板行序） */
export const STAT_ROW_KEYS = [
  "volume",
  "delta",
  "deltaPct",
  "sessionDelta",
  "maxDelta",
  "minDelta",
  "bid",
  "ask",
  "trades",
  "time",
  "maxVolumePrice",
  "vwap",
] as const;
export type StatRowKey = (typeof STAT_ROW_KEYS)[number];

/** 默认行（TapeDelta 首页图：Volume / Delta / Delta%） */
export const DEFAULT_STAT_ROWS: readonly StatRowKey[] = ["volume", "delta", "deltaPct"] as const;

export const STAT_ROW_LABELS: Record<StatRowKey, string> = {
  volume: "Volume",
  delta: "Delta",
  deltaPct: "Delta %",
  sessionDelta: "Session Δ",
  maxDelta: "Max Δ",
  minDelta: "Min Δ",
  bid: "Bid",
  ask: "Ask",
  trades: "Trades",
  time: "Time",
  maxVolumePrice: "Max Vol @",
  vwap: "VWAP",
};

/** 着色类型：signed = 正负双色（买/卖色）；unsigned = 单色渐变（bid 卖色 / ask 买色 / 其余中性）；price = 不着色 */
export type StatRowKind = "signed" | "unsigned" | "price";
export const STAT_ROW_KIND: Record<StatRowKey, StatRowKind> = {
  volume: "unsigned",
  delta: "signed",
  deltaPct: "signed",
  sessionDelta: "signed",
  maxDelta: "signed",
  minDelta: "signed",
  bid: "unsigned",
  ask: "unsigned",
  trades: "unsigned",
  time: "unsigned",
  maxVolumePrice: "price",
  vwap: "price",
};

const isStatRowKey = (k: unknown): k is StatRowKey =>
  typeof k === "string" && (STAT_ROW_KEYS as readonly string[]).includes(k);

/** 宿主传入的行列表 → 合法键（保持传入顺序，丢弃未知键与重复项；undefined → 默认三行） */
export function normalizeStatRows(rows: readonly unknown[] | undefined): StatRowKey[] {
  if (!rows) return [...DEFAULT_STAT_ROWS];
  const out: StatRowKey[] = [];
  for (const r of rows) if (isStatRowKey(r) && !out.includes(r)) out.push(r);
  return out;
}

/** 面板自然高度：标题 20 + 行数 × 18；折叠只留标题 */
export function statisticPaneHeight(rowCount: number, collapsed: boolean): number {
  return collapsed ? STAT_TITLE_H : STAT_TITLE_H + Math.max(0, Math.floor(rowCount)) * STAT_ROW_H;
}

/** 单根 bar 的十二项统计；undefined = 数据源未提供（画 "—"）。数量类按 volumeUnit 折算（usd = 量 × 档价） */
export type BarStats = Record<StatRowKey, number | undefined>;

export type StatValueOpts = {
  volumeUnit: VolumeUnit;
  /** 该 bar 在当前聚合视图下的 POC 价（缺省用 bar.pocPrice） */
  pocPrice?: number;
};

/** 不含 Session Δ（需序列上下文，见 computeStatColumns）的 bar 级统计 */
export function computeBarStats(bar: FootprintBar, o: StatValueOpts): BarStats {
  const usd = o.volumeUnit === "usd";
  let volume = 0;
  let delta = 0;
  let bid = 0;
  let ask = 0;
  let maxDelta: number | undefined;
  let minDelta: number | undefined;
  let qtySum = 0;
  let pxQty = 0;
  let trades: number | undefined;
  let dwell: number | undefined;
  let anyLevel = false;
  for (const lv of bar.levels) {
    const total = lv.bidVolume + lv.askVolume;
    if (!total) continue;
    anyLevel = true;
    const k = usd ? lv.price : 1;
    const d = (lv.askVolume - lv.bidVolume) * k;
    volume += total * k;
    delta += d;
    bid += lv.bidVolume * k;
    ask += lv.askVolume * k;
    if (maxDelta === undefined || d > maxDelta) maxDelta = d;
    if (minDelta === undefined || d < minDelta) minDelta = d;
    qtySum += total;
    pxQty += total * lv.price;
    if (lv.trades !== undefined) trades = (trades ?? 0) + lv.trades;
    if (lv.dwellMs !== undefined) dwell = (dwell ?? 0) + lv.dwellMs;
  }
  if (!anyLevel) {
    // 空档位（klines 回退）：只有 bar 级汇总可用，usd 按收盘价折算；档级极值 / VWAP 不可得
    const k = usd ? bar.close : 1;
    volume = bar.totalVolume * k;
    delta = bar.delta * k;
    bid = bar.bidVolume * k;
    ask = bar.askVolume * k;
  }
  if (bar.trades !== undefined) trades = bar.trades;
  const poc = o.pocPrice !== undefined && o.pocPrice > 0 ? o.pocPrice : bar.pocPrice;
  return {
    volume,
    delta,
    deltaPct: volume > 0 ? (delta / volume) * 100 : undefined,
    sessionDelta: undefined,
    maxDelta,
    minDelta,
    bid,
    ask,
    trades,
    time: dwell === undefined ? undefined : dwell / 1000,
    maxVolumePrice: poc > 0 ? poc : undefined,
    vwap: qtySum > 0 ? pxQty / qtySum : undefined,
  };
}

/** Session Δ 序列：按 UTC 日（volume-profile.sessionStartOf）累计 delta，跨日归零；与 bars 下标对齐 */
export function sessionDeltaSeries(
  bars: readonly FootprintBar[],
  volumeUnit: VolumeUnit,
  end = bars.length,
): number[] {
  const out: number[] = [];
  let acc = 0;
  let session = NaN;
  const n = Math.min(bars.length, Math.max(0, end));
  for (let i = 0; i < n; i++) {
    const b = bars[i];
    if (!b) break;
    const s = sessionStartOf(b.time);
    if (s !== session) {
      session = s;
      acc = 0;
    }
    acc += computeBarStats(b, { volumeUnit }).delta ?? 0;
    out.push(acc);
  }
  return out;
}

export type StatColumnsOpts = {
  volumeUnit: VolumeUnit;
  /** 聚合视图 POC（引擎 footprintViewOf(b).pocPrice）；缺省用 bar.pocPrice */
  pocPriceOf?: (b: FootprintBar) => number;
};

/** 可见窗口 [startIdx, startIdx + count) 的逐列统计（含 Session Δ，需从序列头累计） */
export function computeStatColumns(
  bars: readonly FootprintBar[],
  startIdx: number,
  count: number,
  o: StatColumnsOpts,
): BarStats[] {
  const end = Math.min(bars.length, startIdx + count);
  const session = sessionDeltaSeries(bars, o.volumeUnit, end);
  const cols: BarStats[] = [];
  for (let i = Math.max(0, startIdx); i < end; i++) {
    const b = bars[i];
    if (!b) break;
    const s = computeBarStats(b, { volumeUnit: o.volumeUnit, pocPrice: o.pocPriceOf?.(b) });
    s.sessionDelta = session[i];
    cols.push(s);
  }
  return cols;
}

export type StatFormatOpts = { volumeUnit: VolumeUnit; tick: number };

/** 单元格文本：数量类按单位缩写（usd fmtNotional / coin fmtCoin），带符号项 +/−，Delta% 保留 1 位小数，价格按 tick，缺省 "—" */
export function formatStatCell(key: StatRowKey, v: number | undefined, o: StatFormatOpts): string {
  if (v === undefined || !Number.isFinite(v)) return "—";
  const fu = o.volumeUnit === "usd" ? fmtNotional : fmtCoin;
  switch (key) {
    case "volume":
    case "bid":
    case "ask":
      return fu(v);
    case "delta":
    case "sessionDelta":
    case "maxDelta":
    case "minDelta":
      return fmtSigned(v, fu);
    case "deltaPct":
      return fmtSigned(v, (n) => `${n.toFixed(1)}%`);
    case "trades":
      return String(Math.round(v));
    case "time":
      return `${v.toFixed(1)}s`;
    case "maxVolumePrice":
    case "vwap":
      return fmt(v, o.tick);
  }
}

export type StatPalette = { buy: string; sell: string; neutral: string };

/** 可见范围内该行的归一分母（max |v|；price 行恒 0） */
export function statRowMaxAbs(cols: readonly BarStats[], key: StatRowKey): number {
  if (STAT_ROW_KIND[key] === "price") return 0;
  let m = 0;
  for (const c of cols) {
    const v = c[key];
    if (v === undefined || !Number.isFinite(v)) continue;
    const a = Math.abs(v);
    if (a > m) m = a;
  }
  return m;
}

/** 单元格底色：signed 按符号取买/卖色，unsigned 单色（bid 卖色 / ask 买色 / 其余中性），alpha 随归一值线性；0 / 缺省 / 价格行不着色 */
export function statCellFill(
  key: StatRowKey,
  v: number | undefined,
  maxAbs: number,
  pal: StatPalette,
): string | null {
  const kind = STAT_ROW_KIND[key];
  if (kind === "price" || v === undefined || !Number.isFinite(v) || v === 0 || !(maxAbs > 0))
    return null;
  const norm = Math.min(1, Math.abs(v) / maxAbs);
  // alpha 取三位小数：fillStyle 字符串稳定（黄金快照 / 断言不带浮点尾数）
  const a = Math.round((STAT_ALPHA_MIN + norm * (STAT_ALPHA_MAX - STAT_ALPHA_MIN)) * 1000) / 1000;
  if (kind === "signed") return withAlpha(v > 0 ? pal.buy : pal.sell, a);
  const base = key === "bid" ? pal.sell : key === "ask" ? pal.buy : pal.neutral;
  return withAlpha(base, a);
}

export type StatGeom = {
  top: number;
  height: number;
  plotW: number;
  barW: number;
  xAt: (i: number) => number;
  collapsed: boolean;
};

export type StatRowLayout = { key: StatRowKey; label: string; y: number; h: number };
export type StatCellLayout = {
  key: StatRowKey;
  /** 可见 bar 下标 */
  i: number;
  x: number;
  y: number;
  w: number;
  h: number;
  fill: string | null;
  text: string;
  /** 文本是否放得下（10px 等宽 ≈ 6.2px/字；放不下只留底色） */
  showText: boolean;
};
export type StatisticLayout = { rowH: number; rows: StatRowLayout[]; cells: StatCellLayout[] };

/** 行高：面板内高 ÷ 行数，钳到 [STAT_ROW_MIN_H, STAT_ROW_MAX_H]（自然高度时恰为 18） */
export function statRowHeight(height: number, rowCount: number): number {
  if (rowCount <= 0) return STAT_ROW_H;
  const h = (height - STAT_TITLE_H) / rowCount;
  return Math.max(STAT_ROW_MIN_H, Math.min(STAT_ROW_MAX_H, h));
}

/** 纯布局：行（放不下的整行裁掉）+ 单元格（fill / 文本 / 是否显示文本） */
export function layoutStatisticRows(
  cols: readonly BarStats[],
  rows: readonly StatRowKey[],
  g: StatGeom,
  o: StatFormatOpts & { palette: StatPalette },
): StatisticLayout {
  const rowH = statRowHeight(g.height, rows.length);
  const outRows: StatRowLayout[] = [];
  const cells: StatCellLayout[] = [];
  if (g.collapsed) return { rowH, rows: outRows, cells };
  const bottom = g.top + g.height;
  const textAvail = g.barW - 2;
  for (let r = 0; r < rows.length; r++) {
    const y = g.top + STAT_TITLE_H + r * rowH;
    if (y + rowH > bottom + 0.5) break;
    const key = rows[r];
    outRows.push({ key, label: STAT_ROW_LABELS[key], y, h: rowH });
    const maxAbs = statRowMaxAbs(cols, key);
    for (let i = 0; i < cols.length; i++) {
      const v = cols[i][key];
      const text = formatStatCell(key, v, o);
      cells.push({
        key,
        i,
        x: g.xAt(i),
        y,
        w: Math.max(1, g.barW - 1),
        h: Math.max(1, rowH - 1),
        fill: statCellFill(key, v, maxAbs, o.palette),
        text,
        showText: text.length * STAT_CELL_FONT_PX * 0.62 <= textAvail,
      });
    }
  }
  return { rowH, rows: outRows, cells };
}

export type StatisticPaneParams = {
  t: EngineTheme;
  cols: readonly BarStats[];
  rows: readonly StatRowKey[];
  plotW: number;
  axisW: number;
  w: number;
  barW: number;
  xAt: (i: number) => number;
  hoverIdx: number;
  collapsed: boolean;
  volumeUnit: VolumeUnit;
  tick: number;
  palette: StatPalette;
};

/** 绘制统计面板内容（分隔手柄 / 面板底 / 上边框已由 renderPane 画好）：标题 → 行分隔线 + 右轴行标签 → 单元格 → 悬停列框 */
export function drawStatisticPane(ctx: DrawBackend, pane: OfcPane, P: StatisticPaneParams) {
  const { t, plotW } = P;
  const { top, height } = pane;
  ctx.font = "500 10px system-ui, sans-serif";
  ctx.fillStyle = t.labelText;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText(`${P.collapsed ? "▸" : "▾"} ${STAT_TITLE}`, 8, top + 5);
  if (P.collapsed) return;
  const L = layoutStatisticRows(
    P.cols,
    P.rows,
    { top, height, plotW, barW: P.barW, xAt: P.xAt, collapsed: false },
    { volumeUnit: P.volumeUnit, tick: P.tick, palette: P.palette },
  );
  if (!L.rows.length) return;
  // 行分隔线（每行顶边）+ 右轴列的行标签
  ctx.fillStyle = withAlpha(t.paneBorder, 0.7);
  for (const r of L.rows) ctx.fillRect(0, Math.round(r.y), plotW, 1);
  ctx.font = STAT_LABEL_FONT;
  ctx.fillStyle = t.labelText;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  for (const r of L.rows) ctx.fillText(r.label, plotW + 6, r.y + r.h / 2);
  // 单元格底色
  for (const c of L.cells) {
    if (!c.fill) continue;
    ctx.fillStyle = c.fill;
    ctx.fillRect(c.x, c.y + 1, c.w, c.h - 1);
  }
  // 单元格文本（放得下才画）
  ctx.font = STAT_CELL_FONT;
  ctx.fillStyle = t.fpText;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const c of L.cells) {
    if (!c.showText) continue;
    ctx.fillText(c.text, c.x + P.barW / 2, c.y + L.rowH / 2);
  }
  // 悬停列：整列细框
  if (P.hoverIdx >= 0 && P.hoverIdx < P.cols.length) {
    const first = L.rows[0];
    const last = L.rows[L.rows.length - 1];
    ctx.strokeStyle = withAlpha(t.text, 0.9);
    ctx.lineWidth = 1;
    ctx.strokeRect(
      P.xAt(P.hoverIdx) + 0.5,
      first.y + 0.5,
      Math.max(1, P.barW - 1),
      last.y + last.h - first.y - 1,
    );
  }
}

/** 统计面板悬停 tooltip：`Bar #n · HH:MM` + 全部有值的指标（两项一行） */
export function statisticTooltipLines(
  b: FootprintBar,
  gi: number,
  stats: BarStats,
  o: StatFormatOpts,
): string[] {
  const d = new Date(b.time * 1000);
  const hhmm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  const lines = [`Bar #${gi} · ${hhmm}`];
  const items: string[] = [];
  for (const key of STAT_ROW_KEYS) {
    const v = stats[key];
    if (v === undefined || !Number.isFinite(v)) continue;
    items.push(`${STAT_ROW_LABELS[key]} ${formatStatCell(key, v, o)}`);
  }
  for (let k = 0; k < items.length; k += 2) lines.push(items.slice(k, k + 2).join(" · "));
  return lines;
}
