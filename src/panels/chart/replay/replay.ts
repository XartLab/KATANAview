// SPDX-License-Identifier: AGPL-3.0-only
import { plural, t } from '@lingui/core/macro'
import { textOf } from '../../../i18n/text'
import { bucketRule, bucketStart } from '@katanaview/market/resample'
import { frameLabel, frameMs, parseFrame } from '@katanaview/market/frames'
import { translateText } from '../../../i18n/translate-message'
import type { Settings } from '../../kit/types'
import { formatDateTime } from '../../../time/format'
import type { DisplayZone } from '../../../time/zone'
import { FOOTPRINT_NAME, TPO_NAME } from '../shared'
import { TIMEFRAME_IDS } from '../../kit/timeframe-presets'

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
const HOUR = 60 * MINUTE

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
].map((id) => frameMs(id)!)

/** 这张图不能回放的原因（照 TradingView 的不支持清单，我们有的：Range、Renko、Line break、Kagi、P&F、足迹、TPO）；能回放是 null。 */
export function replayBlocker(settings: Settings): string | null {
  if (settings.chartType === 'footprint') return t`${textOf(FOOTPRINT_NAME)}不支持回放`
  if (settings.chartType === 'tpo') return t`${textOf(TPO_NAME)}图型不支持回放`
  if (settings.barType === 'range') return t`范围图柱不支持回放`
  if (settings.barType === 'renko') return t`砖形图柱不支持回放`
  if (settings.barType === 'linebreak') return t`新价线图表柱不支持回放`
  if (settings.barType === 'kagi') return t`卡吉图柱不支持回放`
  if (settings.barType === 'pnf') return t`点数图柱不支持回放`
  return null
}

/** 图表的周期（毫秒）；月线以上不是定长、非时间柱没有周期，返回 null。 */
export const chartIntervalMs = (settings: Settings): number | null =>
  settings.barType === 'time' ? frameMs(String(settings.timeframe)) : null

/** 周线、月线、季线、年线：回放周期只能是 1 天。 */
const calendarFrame = (settings: Settings) => settings.barType === 'time' && !chartIntervalMs(settings)
const weeklyFrame = (settings: Settings) =>
  settings.barType === 'time' && parseFrame(String(settings.timeframe))?.unit === 'W'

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
  const preset = TIMEFRAME_IDS.find((id) => frameMs(id) === step)
  if (preset) return translateText(frameLabel(preset))
  if (step % DAY === 0) return t`${plural(step / DAY, { other: '# 日' })}`
  if (step % (60 * MINUTE) === 0) return t`${plural(step / (60 * MINUTE), { other: '# 小时' })}`
  if (step % MINUTE === 0) return t`${plural(step / MINUTE, { other: '# 分钟' })}`
  return t`${plural(step / SECOND, { other: '# 秒' })}`
}

/** 回放时刻读数：YYYY-MM-DD HH:mm:ss，按这张图实际用的时区写；回放交易面板里的时刻也走同一个写法（time/format 的 formatDateTime）。 */
export const clockText = (time: number, zone: DisplayZone) => formatDateTime(time, zone)

/** 时刻所在那根柱的开盘时间（数据源的桶规则，见 @katanaview/market 的 resample.ts）。非时间柱按分钟取整。 */
export function barOpenAt(settings: Settings, time: number): number {
  if (settings.barType !== 'time') return bucketStart(time, { kind: 'intraday', ms: MINUTE })
  const frame = parseFrame(String(settings.timeframe))
  return frame ? bucketStart(time, bucketRule(frame)) : time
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

/**
 * ×60 以上的档每秒最多走多少市场时间：1 小时（原来最快的 ×60 走 1 分钟步）。再快的话，回放的逐笔订阅一次补推（最多 10 分钟，
 * history-replay.ts 的 STREAM_CATCHUP_MS）会跳过成交，回放撮合就会漏单。所以 ×100、×300、×1000 只给秒级的回放周期（照 ATAS 的逐笔回放到 ×1000）。
 * ×60 及以下的档照旧全给（大周期的回放本来就是一根一根放，不靠逐笔）。
 */
const FAST_LIMIT_MS = HOUR

/** 这个回放周期能选的速度档。 */
export const speedChoices = (step: number, speeds: readonly number[]): number[] =>
  speeds.filter((speed) => speed <= 60 || speed * step <= FAST_LIMIT_MS)

/** 换了回放周期以后速度还能不能用：不能用就退到能选的最快一档。 */
export const fitSpeed = (speed: number, step: number, speeds: readonly number[]): number => {
  const choices = speedChoices(step, speeds)
  return choices.includes(speed) ? speed : Math.max(...choices.filter((choice) => choice <= speed))
}
