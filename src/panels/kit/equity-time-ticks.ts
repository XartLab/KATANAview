// SPDX-License-Identifier: AGPL-3.0-only
import { TimeMarks, type TimeZoneMode } from '@katanaview/chart'
import { intlLocale } from '../../i18n/intl-locale'

// 权益曲线的横轴刻度：用图表包的时间轴刻度（TimeMarks），按显示时区写；喂给 @katanaview/ui 的 EquityCurve 的 xTicks（#1931 从 EquityCurve.tsx 拆出）。

const TICK_GAP = 56
// 刻度候选的取样间隔：整秒到整天，取「每 4px 不多于一个候选」的最小那档。候选每个都要按时区拆一次时间（Intl），
// 按像素封顶，一条曲线最多几百个，回放播放时跟着重画也不卡。整几小时、整天按 UTC 对齐，跨日刻度在非整点时区会偏几个像素。
const SAMPLE_STEPS = [1, 5, 15, 60, 300, 900, 3600, 3 * 3600, 6 * 3600, 12 * 3600, 86_400].map(
  (seconds) => seconds * 1000,
)
const SAMPLE_PX = 4

/**
 * 横轴刻度：start..end 按整秒 / 整分 / 整点取样，交给图表包的 TimeMarks 挑（年 > 月 > 日 > 整点 > 分 > 秒，相邻至少隔 56px），
 * 写法跟图表的时间轴一样（跨日写日期，其余写 时:分）。
 */
export function timeTicks(
  start: number,
  end: number,
  plot: number,
  zone: TimeZoneMode,
): { time: number; label: string }[] {
  if (end <= start) return []
  const span = end - start
  const step = SAMPLE_STEPS.find((candidate) => span / candidate <= plot / SAMPLE_PX) ?? SAMPLE_STEPS.at(-1)!
  const samples: { time: number }[] = []
  for (let time = Math.ceil(start / step) * step; time <= end; time += step) samples.push({ time })
  if (samples.length === 0) return []
  const marks = new TimeMarks()
  marks.sync(samples, zone, '24', intlLocale())
  const pixelsPerSample = (plot * step) / span
  return marks.ticks(0, samples.length - 1, TICK_GAP / pixelsPerSample).map(({ time, label }) => ({ time, label }))
}
