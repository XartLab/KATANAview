import { bucketStart } from '@katanaview/market'
import type { Settings } from '../kit/types'
import { formatZoned, type Zone } from '../kit/zone-time'
import { labelOf, TIMEFRAME_MS, TIMEFRAMES } from './shared'

// 行情回放里图表这一侧的纯逻辑（#251）：哪些图型不能回放、回放周期（每一步推进多少市场时间）能选哪些、自动选择选哪个、
// 起点怎么对到柱上、读数怎么写。回放时钟本身在 connections/replay.ts，怎么用到图上在 replay-session.ts。
//
// 行为出处（只参考行为，不抄代码），2026-10-11 读自 TradingView 帮助中心：
// - Bar Replay: how and why to test a strategy in the past（support/solutions/43000712747）：
//   回放按钮进入、点一根 K 线（或选日期、随机 K 线）当起点、播放 / 前进一根 / 速度 / 回放周期 / 跳回实时、
//   Renko、Kagi、PnF、Range、Line Break、足迹、TPO 不支持回放。
// - How to select replay interval for the Bar Replay（support/solutions/43000739158）：
//   「自动选择」时单图用图表周期，多图用各图都能整除的最大公共周期；秒级图最小 1 秒，分钟和日线最小 1 分钟，周线、月线只能 1 天。

const SECOND = 1000
const MINUTE = 60 * SECOND
const DAY = 86_400_000

/** 能选的回放周期（毫秒，从小到大）：秒级图的 1 秒，1 分钟到 1 日。 */
const STEP_CHOICES = [
  'S1',
  'M1',
  'M2',
  'M3',
  'M5',
  'M10',
  'M15',
  'M30',
  'M45',
  'H1',
  'H2',
  'H4',
  'H6',
  'H8',
  'H12',
  'D',
].map((id) => TIMEFRAME_MS[id])

/** 这张图不能回放的原因（照 TradingView 的不支持清单，我们有的：Range、Renko、Line break、Kagi、P&F、足迹、TPO）；能回放是 null。 */
export function replayBlocker(settings: Settings): string | null {
  if (settings.chartType === 'footprint') return 'Footprint 图型不支持回放'
  if (settings.chartType === 'tpo') return 'TPO 图型不支持回放'
  if (settings.barType === 'range') return 'Range 柱不支持回放'
  if (settings.barType === 'renko') return 'Renko 柱不支持回放'
  if (settings.barType === 'linebreak') return 'Line break 柱不支持回放'
  if (settings.barType === 'kagi') return 'Kagi 柱不支持回放'
  if (settings.barType === 'pnf') return 'P&F 柱不支持回放'
  return null
}

/** 图表的周期（毫秒）；月线以上不是定长、非时间柱没有周期，返回 null。 */
export const chartIntervalMs = (settings: Settings): number | null =>
  settings.barType === 'time' ? (TIMEFRAME_MS[String(settings.timeframe)] ?? null) : null

/** 周线、月线、季线、年线：回放周期只能是 1 天。 */
const calendarFrame = (settings: Settings) => settings.barType === 'time' && !chartIntervalMs(settings)
const weeklyFrame = (settings: Settings) => settings.barType === 'time' && settings.timeframe === 'W'

/**
 * 这张图能选的回放周期（毫秒，从小到大）：不大于图表周期；秒级图最小 1 秒，其余最小 1 分钟，周线、月线只有 1 天。
 * 非时间柱没有周期，1 分钟到 1 日都能选。
 */
export function stepChoices(settings: Settings): number[] {
  if (calendarFrame(settings) || weeklyFrame(settings)) return [DAY]
  const interval = chartIntervalMs(settings)
  const floor = interval !== null && interval < MINUTE ? SECOND : MINUTE
  return STEP_CHOICES.filter((step) => step >= floor && step <= (interval ?? DAY))
}

/** 这张图自动选择的回放周期：图表周期（月线以上 1 天，非时间柱 1 分钟）。 */
export function autoStep(settings: Settings): number {
  if (calendarFrame(settings) || weeklyFrame(settings)) return DAY
  return chartIntervalMs(settings) ?? MINUTE
}

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b))

/** 全部图表时自动选择的回放周期：各图的自动周期的最大公约数（各图都能整除的最大周期）。 */
export const autoStepAll = (all: readonly Settings[]): number =>
  all.map(autoStep).reduce((common, step) => gcd(common, step))

/** 回放周期写给人看：对上周期表就用它的名字（5 分钟），否则按秒、分、小时、日写。 */
export function stepLabel(step: number): string {
  const id = Object.entries(TIMEFRAME_MS).find(([, ms]) => ms === step)?.[0]
  if (id && TIMEFRAMES.some(([known]) => known === id)) return labelOf(TIMEFRAMES, id)
  if (step % DAY === 0) return `${step / DAY} 日`
  if (step % (60 * MINUTE) === 0) return `${step / (60 * MINUTE)} 小时`
  if (step % MINUTE === 0) return `${step / MINUTE} 分钟`
  return `${step / SECOND} 秒`
}

/** 回放时刻读数：YYYY-MM-DD HH:mm:ss，按图表的时区设置（本地 / UTC）写；回放交易面板里的时刻也走同一个写法（kit/zone-time）。 */
export const clockText = (time: number, zone: Zone) => formatZoned(time, zone)

const MONTHS: Record<string, number> = { MN: 1, MN3: 3, Y: 12 }

/** 时刻所在那根柱的开盘时间（数据源的桶规则：分钟桶按 epoch 对齐，周从周一起，月按 UTC 日历）。非时间柱按分钟取整。 */
export function barOpenAt(settings: Settings, time: number): number {
  if (settings.barType !== 'time') return bucketStart(time, { kind: 'minutes', size: 1 })
  const frame = String(settings.timeframe)
  if (frame === 'W') return bucketStart(time, { kind: 'weeks' })
  if (frame in MONTHS) return bucketStart(time, { kind: 'months', size: MONTHS[frame] })
  const ms = TIMEFRAME_MS[frame]
  if (ms === undefined) return time
  return ms < MINUTE ? Math.floor(time / ms) * ms : bucketStart(time, { kind: 'minutes', size: ms / MINUTE })
}

/**
 * 选日期（含「选第一个可用日」）和随机 K 线选出的起点：落在哪根柱就是哪根柱的开盘时间；
 * 早于最早有数据的时刻就用第一根可用的（照 TradingView：选的日期没有数据时跳到第一根可用的）。
 * 不早于最新一根的开盘时间（回放要有「过去」可放）时返回 null。
 */
export function startAt(settings: Settings, time: number, first: number, now: number): number | null {
  const open = barOpenAt(settings, Math.max(time, first))
  const latest = barOpenAt(settings, now)
  return open >= latest ? null : open
}

/** 随机 K 线：最早有数据的时刻到最新一根之间随机一根（random 是 [0, 1) 的随机数）。 */
export function randomStart(settings: Settings, first: number, now: number, random: number): number | null {
  const latest = barOpenAt(settings, now)
  const from = barOpenAt(settings, first)
  if (latest <= from) return null
  const open = barOpenAt(settings, from + Math.floor(random * (latest - from)))
  return open >= latest ? null : open
}

/** 速度写在按钮上：×10。 */
export const speedText = (speed: number) => `×${speed}`
