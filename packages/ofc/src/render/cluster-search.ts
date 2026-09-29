// render/cluster-search.ts —— ATAS Cluster Search（CERE-337；`docs/prd/高级订单流渲染/COMPARISON/atas-features.md`）：
// 按用户规则逐档搜索足迹档位并高亮。纯函数，不读引擎状态。
//
//   规则：Volume ≥ / Delta ≥ / Delta ≤ / Trades ≥ / Time ≥（秒）/ Bid:Ask ≥ / Ask:Bid ≥ —— 同一规则内的条件 AND，
//        没有任何条件的规则视为关（避免一条空规则把全图涂满）；最多 CLUSTER_SEARCH_MAX_RULES 条。
//   高亮：fill = chip 整格铺规则色 alpha 0.35；border = 1.5px 规则色边；text = 该档数字着规则色。
//   命中：每个命中档进 SIGNALS 列表一条 kind = 'CS' 的信号（detail `#n 条件摘要`，n = 规则序号 → tooltip 行 `• CS #n …`），tooltip 一并列出；
//        Cluster Search 独立于 showSignals 总开关（ATAS 里它是单独的指标）。
//
// 量口径：Volume / Delta 用交易所原始量（与 maxVolumeFilter 同口径，不随 Volume Unit 变）；Time 用秒（与 Time 簇模式显示一致）。

import type { DrawBackend } from "../draw-backend";
import type { Signal } from "../signals";
import type { FootprintBar, FootprintLevel } from "../types";
import type { FpOutline, FpRect, FpText } from "./footprint-layout";

export type ClusterSearchStyle = "fill" | "border" | "text";
export const CLUSTER_SEARCH_STYLES: readonly ClusterSearchStyle[] = [
  "fill",
  "border",
  "text",
] as const;
/** 抽屉 / 引擎都最多 5 条规则 */
export const CLUSTER_SEARCH_MAX_RULES = 5;
export const CLUSTER_SEARCH_FILL_ALPHA = 0.35;
export const CLUSTER_SEARCH_BORDER_WIDTH = 1.5;

export type ClusterSearchRule = {
  /** 档位总量（bid + ask）≥ N */
  volumeGte?: number;
  /** 档位 delta（ask − bid）≥ N / ≤ N */
  deltaGte?: number;
  deltaLte?: number;
  /** 档位成交笔数 ≥ N（数据源未提供 trades 时不命中） */
  tradesGte?: number;
  /** 档位驻留时间 ≥ N 秒（数据源未提供 dwellMs 时不命中） */
  timeGte?: number;
  /** bid ÷ ask ≥ N（主动卖占优）/ ask ÷ bid ≥ N（主动买占优）；分母 0 且分子 > 0 视为 ∞ 命中 */
  bidAskRatioGte?: number;
  askBidRatioGte?: number;
  /** #rrggbb */
  color: string;
  style: ClusterSearchStyle;
  /** SIGNALS 区标签（缺省 `#n`，n = 规则在数组中的序号，1 起；tooltip 行读作 `• CS #n …`） */
  label?: string;
};

const CONDITION_KEYS = [
  "volumeGte",
  "deltaGte",
  "deltaLte",
  "tradesGte",
  "timeGte",
  "bidAskRatioGte",
  "askBidRatioGte",
] as const;
type ConditionKey = (typeof CONDITION_KEYS)[number];

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** 至少一个有限条件才算有效规则 */
export function clusterSearchRuleActive(r: ClusterSearchRule): boolean {
  return CONDITION_KEYS.some((k) => finite(r[k]));
}

/** 规则的人读摘要（tooltip detail）：`vol≥100 · Δ≤-50 · ask:bid≥3` */
export function describeClusterSearchRule(r: ClusterSearchRule): string {
  const parts: string[] = [];
  if (finite(r.volumeGte)) parts.push(`vol≥${r.volumeGte}`);
  if (finite(r.deltaGte)) parts.push(`Δ≥${r.deltaGte}`);
  if (finite(r.deltaLte)) parts.push(`Δ≤${r.deltaLte}`);
  if (finite(r.tradesGte)) parts.push(`trades≥${r.tradesGte}`);
  if (finite(r.timeGte)) parts.push(`time≥${r.timeGte}s`);
  if (finite(r.bidAskRatioGte)) parts.push(`bid:ask≥${r.bidAskRatioGte}`);
  if (finite(r.askBidRatioGte)) parts.push(`ask:bid≥${r.askBidRatioGte}`);
  return parts.join(" · ");
}

/** 分子 ÷ 分母，分母 0 时分子 > 0 → ∞、否则 0 */
function ratio(num: number, den: number): number {
  if (den > 0) return num / den;
  return num > 0 ? Infinity : 0;
}

/** 单档是否命中规则（AND）；无条件规则恒不命中 */
export function matchClusterSearchLevel(lv: FootprintLevel, r: ClusterSearchRule): boolean {
  if (!clusterSearchRuleActive(r)) return false;
  const total = lv.bidVolume + lv.askVolume;
  const delta = lv.askVolume - lv.bidVolume;
  if (finite(r.volumeGte) && !(total >= r.volumeGte)) return false;
  if (finite(r.deltaGte) && !(delta >= r.deltaGte)) return false;
  if (finite(r.deltaLte) && !(delta <= r.deltaLte)) return false;
  if (finite(r.tradesGte) && !(lv.trades !== undefined && lv.trades >= r.tradesGte)) return false;
  if (finite(r.timeGte) && !(lv.dwellMs !== undefined && lv.dwellMs / 1000 >= r.timeGte))
    return false;
  if (finite(r.bidAskRatioGte) && !(ratio(lv.bidVolume, lv.askVolume) >= r.bidAskRatioGte))
    return false;
  if (finite(r.askBidRatioGte) && !(ratio(lv.askVolume, lv.bidVolume) >= r.askBidRatioGte))
    return false;
  return true;
}

/** 一根 bar 的命中索引：档位价 → 命中的规则下标（升序） */
export function clusterSearchHits(
  levels: readonly FootprintLevel[],
  rules: readonly ClusterSearchRule[],
): Map<number, number[]> {
  const out = new Map<number, number[]>();
  if (!rules.length) return out;
  for (const lv of levels) {
    if (lv.bidVolume + lv.askVolume <= 0) continue;
    let hit: number[] | null = null;
    for (let k = 0; k < rules.length; k++) {
      if (!matchClusterSearchLevel(lv, rules[k])) continue;
      if (!hit) hit = [];
      hit.push(k);
    }
    if (hit) out.set(lv.price, hit);
  }
  return out;
}

/** 规则标签：自定义 label 或 `#n`（tooltip 已带 `CS` 代号，整行 = `• CS #n vol≥100  价`） */
export function clusterSearchLabel(r: ClusterSearchRule, index: number): string {
  return r.label || `#${index + 1}`;
}

/** 全部 bars 的命中 → kind = 'CS' 信号（每个命中档 × 规则一条，按 barIdx 升序、价格从高到低） */
export function clusterSearchSignals(
  bars: readonly FootprintBar[],
  rules: readonly ClusterSearchRule[],
): Signal[] {
  const out: Signal[] = [];
  if (!rules.length) return out;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const hits = clusterSearchHits(b.levels, rules);
    if (!hits.size) continue;
    const prices = [...hits.keys()].sort((a, c) => c - a);
    for (const price of prices) {
      for (const k of hits.get(price)!) {
        const r = rules[k];
        out.push({
          kind: "CS",
          barIdx: i,
          barTime: b.time,
          price,
          detail: `${clusterSearchLabel(r, k)} ${describeClusterSearchRule(r)}`,
        });
      }
    }
  }
  return out;
}

export type ClusterSearchGeom = {
  /** chip 列左缘 x 与列宽 */
  chipX: number;
  chipW: number;
  /** 行高（chip 高） */
  rowPx: number;
  /** 档位价 → chip 顶边 y */
  cellTop: (price: number) => number;
};

export type ClusterSearchLayout = {
  /** fill 样式：整格规则色（alpha 已合成进 color） */
  fills: FpRect[];
  /** border 样式：1.5px 规则色边 */
  outlines: FpOutline[];
  /** text 样式：档位价 → 数字颜色（同档多条 text 规则时后者覆盖前者） */
  textColors: Map<number, string>;
};

/** 命中 → 待画元素；fill / border 按 chip 整格（bid|ask 两侧一起），text 只记颜色由 recolorClusterSearchTexts 套到数字上 */
export function layoutClusterSearch(
  hits: ReadonlyMap<number, readonly number[]>,
  rules: readonly ClusterSearchRule[],
  g: ClusterSearchGeom,
  alpha: (hex: string, a: number) => string,
): ClusterSearchLayout {
  const fills: FpRect[] = [];
  const outlines: FpOutline[] = [];
  const textColors = new Map<number, string>();
  for (const [price, ks] of hits) {
    const y = g.cellTop(price);
    for (const k of ks) {
      const r = rules[k];
      if (!r) continue;
      if (r.style === "fill")
        fills.push({
          x: g.chipX,
          y,
          w: g.chipW,
          h: g.rowPx,
          color: alpha(r.color, CLUSTER_SEARCH_FILL_ALPHA),
        });
      else if (r.style === "border")
        outlines.push({
          x: g.chipX,
          y,
          w: g.chipW,
          h: g.rowPx,
          color: r.color,
          width: CLUSTER_SEARCH_BORDER_WIDTH,
        });
      else textColors.set(price, r.color);
    }
  }
  return { fills, outlines, textColors };
}

/** text 样式：把 layoutFootprintBar 产出的该档数字（y = 行中心）改成规则色；footer 在最低 chip 之下，不会误染 */
export function recolorClusterSearchTexts(
  texts: FpText[],
  textColors: ReadonlyMap<number, string>,
  rowCenterOf: (price: number) => number,
): void {
  if (!textColors.size) return;
  const centers: Array<[number, string]> = [...textColors].map(([p, c]) => [rowCenterOf(p), c]);
  for (const t of texts) {
    for (const [cy, color] of centers) {
      if (Math.abs(t.y - cy) < 0.5) {
        t.color = color;
        break;
      }
    }
  }
}

/** 提交 fill / border：fill 在 chip 底色之上、数字之下；border 1.5px 描在 chip 边缘 */
export function drawClusterSearchHighlights(
  ctx: DrawBackend,
  fills: readonly FpRect[],
  outlines: readonly FpOutline[],
) {
  for (const f of fills) {
    ctx.fillStyle = f.color;
    ctx.fillRect(f.x, f.y, f.w, f.h);
  }
  for (const o of outlines) {
    ctx.strokeStyle = o.color;
    ctx.lineWidth = o.width;
    ctx.strokeRect(o.x, o.y, o.w, o.h);
  }
  if (outlines.length) ctx.lineWidth = 1;
}

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

/** setOptions 入口：非数组 → []；逐条校验（color 必须 #rrggbb、style 必须枚举、条件只收有限数字、无条件的丢弃），最多 5 条 */
export function normalizeClusterSearchRules(input: unknown): ClusterSearchRule[] {
  if (!Array.isArray(input)) return [];
  const out: ClusterSearchRule[] = [];
  for (const raw of input) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    if (typeof r.color !== "string" || !HEX_RE.test(r.color)) continue;
    if (!CLUSTER_SEARCH_STYLES.includes(r.style as ClusterSearchStyle)) continue;
    const rule: ClusterSearchRule = { color: r.color, style: r.style as ClusterSearchStyle };
    for (const k of CONDITION_KEYS) {
      const v = r[k];
      if (finite(v)) rule[k as ConditionKey] = v;
    }
    if (typeof r.label === "string" && r.label) rule.label = r.label;
    if (!clusterSearchRuleActive(rule)) continue;
    out.push(rule);
    if (out.length >= CLUSTER_SEARCH_MAX_RULES) break;
  }
  return out;
}
