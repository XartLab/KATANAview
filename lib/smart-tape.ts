// smart-tape —— Tape/Time&Sales 专业化纯函数层（issue #15）
// 规格：docs/ux/atas-capture/smart-tape.md。聚合/过滤/大单分级/tick 方向/Speed of Tape/配置读取
// 全部收口为纯函数，面板（components/terminal/panels/tape.tsx）只做渲染。
// 标注「推断」处 = ATAS 原厂文档信息缺口（见 spec「文档没有的」章节），按工程推断实现。
// 涨跌色铁律：本文件不含任何颜色值——色相恒由 --term-up/--term-down 主题变量决定。

import type { TradePrint } from './orderflow-data'
import { INTERACTION_TOKENS } from './interactionTokens'

const T = INTERACTION_TOKENS.tape

/* ---------- 配置（FieldSpec 值 → 强类型），default 全部来自 interactionTokens.tape ---------- */

export type SmartTapeConfig = {
  /** Show Cumulative Ticks：相同价格同方向连续打印合并（核心差异化能力） */
  aggregate: boolean
  /** 累计打印过滤最小手数（0=不过滤；未命中行降权不移除，spec 交互#6 推断决策） */
  filterMin: number
  /** 累计打印过滤最大手数（0=无上限） */
  filterMax: number
  /** 大单高亮基础阈值（手），分级 = 阈值 × largeTradeTierMultipliers */
  largeThreshold: number
  /** 分离打印过滤范围——仅聚合关闭时生效（官方文档明确约束） */
  sepMin: number
  sepMax: number
  showSpeed: boolean
  showNotional: boolean
  compactVolume: boolean
  rowHeight: number
  /** 时间列是否保留毫秒（关闭时直接截断，不四舍五入）。 */
  showMilliseconds: boolean
}

function readNum(v: unknown, fallback: number): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN
  // 负数手数/阈值无意义，一律回落默认（FieldSpec number 输入框可能被敲进任意值）
  return Number.isFinite(n) && n >= 0 ? n : fallback
}

function readBool(v: unknown, fallback: boolean): boolean {
  return typeof v === 'boolean' ? v : fallback
}
/** PanelInstance.config（松散 Record）→ SmartTapeConfig。缺失/非法字段回落 token 出厂默认。 */
export function readTapeConfig(config: Record<string, unknown> | undefined): SmartTapeConfig {
  const c = config ?? {}
  const rowHeight = readNum(c.rowHeight, T.rowHeightPx)
  return {
    aggregate: readBool(c.aggregate, T.aggregationEnabled),
    filterMin: readNum(c.filterMin, T.cumulativeMinVolume),
    filterMax: readNum(c.filterMax, T.cumulativeMaxVolume),
    largeThreshold: readNum(c.largeThreshold, T.largeTradeThreshold),
    sepMin: readNum(c.sepMin, T.separatedMinVolume),
    sepMax: readNum(c.sepMax, T.separatedMaxVolume),
    showSpeed: readBool(c.showSpeed, T.showSpeedIndicator),
    showNotional: readBool(c.showNotional, T.showNotionalColumn),
    compactVolume: readBool(c.compactVolume, T.minimizeVolumeValues),
    // 行高 <12px 会把行压塌成不可读细条，钳到 12 起
    rowHeight: rowHeight >= 12 ? rowHeight : T.rowHeightPx,
    showMilliseconds: readBool(c.showMilliseconds, false),
  }
}

/**
 * 格式化成交时间：显示毫秒时补齐到三位；关闭时只保留 HH:MM:SS。
 * eventTime 仅用于补充上游没有在 time 中携带的毫秒，不推断日期或时区。
 */
export function formatTapeTime(time: string, eventTime: number | undefined, showMilliseconds: boolean): string {
  const second = time.split('.')[0] ?? time
  if (!showMilliseconds) return second
  const fractional = time.match(/\.(\d{1,3})/)?.[1]
  const millis = fractional
    ? fractional.padEnd(3, '0')
    : Number.isFinite(eventTime)
      ? String(Math.abs(Math.trunc(eventTime!)) % 1000).padStart(3, '0')
      : '000'
  return `${second}.${millis}`
}


/* ---------- 聚合（Show Cumulative Ticks） ---------- */

export type AggregatedPrint = TradePrint & {
  /** 本行聚合的原始打印笔数（1 = 未聚合的单笔） */
  count: number
}

/**
 * 聚合打印：相邻（价格,方向）相同的连续打印合并为一行，还原被拆分的大单（spec C 节核心能力）。
 * 输入/输出均为「最新在前」顺序（与面板滚动缓冲一致）。
 * 聚合窗口的精确时间阈值 ATAS 未文档化（spec 文档缺口）——推断：v1 不设时间窗，
 * 按相邻同价同向合并；fixture 帧节拍 500ms，等效于「同帧及跨帧连续打印」合并。
 * id 取 run 中最旧一笔（时间序第一笔）：增量帧到达时同一 run 的行 key 稳定，
 * React 复用节点原地长大而非重挂（避免整行闪烁重放）。time/price 取最新一笔。
 */
export function aggregateTapePrints(
  prints: readonly TradePrint[],
  enabled: boolean,
): AggregatedPrint[] {
  if (!enabled) return prints.map((p) => ({ ...p, count: 1 }))
  const out: AggregatedPrint[] = []
  for (const p of prints) {
    const last = out[out.length - 1]
    if (last && last.price === p.price && last.side === p.side) {
      // prints 最新在前 ⇒ 当前 p 比 last 更旧：累加量、id 改用更旧的 p.id（run 的时间序首笔）
      last.size += p.size
      last.count += 1
      last.id = p.id
    } else {
      out.push({ ...p, count: 1 })
    }
  }
  return out
}

/* ---------- 大单高亮分级 ---------- */

/** 0=常规 1/2/3=大单三档（阈值 × 分级倍数，倍数推断见 interactionTokens.tape） */
export type TapeMagnitude = 0 | 1 | 2 | 3

export function classifyTradeMagnitude(
  size: number,
  baseThreshold: number,
  multipliers: readonly [number, number, number] = T.largeTradeTierMultipliers,
): TapeMagnitude {
  if (baseThreshold <= 0) return 0 // 阈值 0 = 关闭大单高亮
  if (size >= baseThreshold * multipliers[2]) return 3
  if (size >= baseThreshold * multipliers[1]) return 2
  if (size >= baseThreshold * multipliers[0]) return 1
  return 0
}

/* ---------- 行标注：过滤降权 / 分离打印命中 / tick 方向 ---------- */

export type TapeRowView = AggregatedPrint & {
  magnitude: TapeMagnitude
  /** 累计过滤未命中 → 降权显示（opacity 走 token filteredRowOpacity），不移除 */
  dimmed: boolean
  /** 分离打印过滤命中（仅聚合关闭时可能为 true——官方约束在此强制执行） */
  sepHit: boolean
  /** 相对上一笔（时间序）的 UpTick/DownTick：1=+ / -1=− / 0=平 或无上一笔 */
  tickDir: 1 | 0 | -1
}

/** 单遍标注全部行级视觉状态。rows=最新在前（tickDir 对比 rows[i+1] 即时间序上一笔）。 */
export function annotateTapeRows(
  rows: readonly AggregatedPrint[],
  cfg: SmartTapeConfig,
): TapeRowView[] {
  const sepActive = !cfg.aggregate && (cfg.sepMin > 0 || cfg.sepMax > 0)
  return rows.map((r, i) => {
    const prev = rows[i + 1] // 时间序上一笔
    const tickDir: 1 | 0 | -1 =
      prev === undefined || r.price === prev.price ? 0 : r.price > prev.price ? 1 : -1
    const dimmed =
      (cfg.filterMin > 0 && r.size < cfg.filterMin) ||
      (cfg.filterMax > 0 && r.size > cfg.filterMax)
    const sepHit =
      sepActive && r.size >= cfg.sepMin && (cfg.sepMax <= 0 || r.size <= cfg.sepMax)
    return {
      ...r,
      magnitude: classifyTradeMagnitude(r.size, cfg.largeThreshold),
      dimmed,
      sepHit,
      tickDir,
    }
  })
}

/* ---------- Speed of Tape（spec D 节：原厂页面正文抓取失败，整节按推断实现） ----------
 * 推断依据：Speed of Tape 语义 =「单位时间内成交打印频率，辅助判断市场活跃度突变」（spec D 节
 * 唯一确证信息）。v1 实现为滚动窗口 笔/秒 指示条 + 四级活跃度分级（平静/活跃/急速/爆发），
 * 计算窗口/阈值均为 token 推断默认，待用户手感样本校准（spec「文档没有的」第 1 条）。 */

export type TapeSpeedSample = {
  /** 样本时间戳（ms） */
  t: number
  /** 该帧新增打印笔数 */
  n: number
}

/** 0=平静 1=活跃 2=急速 3=爆发 */
export type TapeSpeedLevel = 0 | 1 | 2 | 3

export const TAPE_SPEED_LABELS: readonly ['平静', '活跃', '急速', '爆发'] = [
  '平静',
  '活跃',
  '急速',
  '爆发',
]

/**
 * 追加速度样本并修剪过期项——ring buffer 封顶（issue #15 验收：行数/缓冲封顶可证）：
 * 时间维度修剪窗口外样本 + 数量维度硬上限 speedSampleCap，双保险防 30min soak 内存增长。
 * 纯函数：返回新数组，不改入参。
 */
export function pushSpeedSample(
  samples: readonly TapeSpeedSample[],
  sample: TapeSpeedSample,
  windowMs: number = T.speedWindowMs,
  cap: number = T.speedSampleCap,
): TapeSpeedSample[] {
  const cutoff = sample.t - windowMs
  const next = samples.filter((s) => s.t > cutoff)
  next.push(sample)
  // 超上限丢最旧（数组头部=最旧，因样本按到达序追加）
  return next.length > cap ? next.slice(next.length - cap) : next
}

/** 滚动窗口内的成交速度（笔/秒）+ 活跃度等级。 */
export function computeTapeSpeed(
  samples: readonly TapeSpeedSample[],
  nowMs: number,
  windowMs: number = T.speedWindowMs,
  thresholds: readonly [number, number, number] = T.speedLevelThresholds,
): { perSec: number; level: TapeSpeedLevel } {
  const cutoff = nowMs - windowMs
  let total = 0
  for (const s of samples) {
    if (s.t > cutoff && s.t <= nowMs) total += s.n
  }
  const perSec = total / (windowMs / 1000)
  const level: TapeSpeedLevel =
    perSec >= thresholds[2] ? 3 : perSec >= thresholds[1] ? 2 : perSec >= thresholds[0] ? 1 : 0
  return { perSec, level }
}

/* ---------- 可见窗口统计（Avg. Vol 列 / 买卖力量指示器数据源） ---------- */

/**
 * avgVol：spec A 节标注「推断计算窗口=可见行范围内滚动平均」——对当前可见行（聚合后）求均量。
 * buyRatio：买卖力量指示器（buySellStrengthIndicator）数据源，可见行内主动买笔数占比 0-1。
 */
export function computeVisibleStats(rows: readonly AggregatedPrint[]): {
  avgVol: number
  buyRatio: number
} {
  if (rows.length === 0) return { avgVol: 0, buyRatio: 0.5 }
  let vol = 0
  let buys = 0
  for (const r of rows) {
    vol += r.size
    if (r.side === 'buy') buys += 1
  }
  return { avgVol: vol / rows.length, buyRatio: buys / rows.length }
}
