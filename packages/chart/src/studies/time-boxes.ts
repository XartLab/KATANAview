// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import { periodKey, periodStart } from './profile'
import { AMBER, BLUE, CYAN, fade, float, n, out, VIOLET } from './study-kit'
import type { MarkRect, StudyDef, StudyNote } from './types'
import { localTime } from './volume-ratio'

// OpenMarket Cookbook W07、W08（https://openmarket.xyz/wrun/cookbook/overview）。
const HOUR = 3_600_000
const DAY = 24 * HOUR

function unavailable(bars: readonly Bar[], key: string, text: string) {
  const note = { key, text }
  return out([], { notes: bars.map(() => note) })
}

function extend(rect: MarkRect, bar: Bar, index: number) {
  rect.to = index
  rect.top = Math.max(rect.top, bar.high)
  rect.bottom = Math.min(rect.bottom, bar.low)
}

// #593（2026-12-27 核对）：东京 09–15、伦敦 08–16:30、纽约 09:30–16。
// 输入是冬令时 UTC 小时，纽约冬季比 UTC 慢 5 小时。以柱的开盘时刻判断归属。
const sessions = [
  { key: 'asia', name: 'Asia', start: 0, end: 6, color: CYAN, zone: '', west: 0 },
  { key: 'london', name: 'London', start: 8, end: 16.5, color: VIOLET, zone: 'Europe/London', west: 0 },
  { key: 'ny', name: 'New York', start: 14.5, end: 21, color: BLUE, zone: 'America/New_York', west: 5 },
] as const

// 英美的夏令时切换都在 UTC 整点。逐笔更新时复用已算过的小时，避免每根都拆日期。
function sessionClock(zone: string, west: number) {
  const offsets = new Map<number, number>()
  return (time: number) => {
    if (!zone) return time
    const hour = periodStart(time, 'h1', 0)
    let offset = offsets.get(hour)
    if (offset === undefined) {
      const local = localTime(hour, zone)
      offset = Date.parse(`${local.date}T00:00:00Z`) + local.minute * 60_000 + west * HOUR - hour
      if (offsets.size >= 24 * 366 * 5) offsets.clear()
      offsets.set(hour, offset)
    }
    return time + offset
  }
}
const clocks = sessions.map(({ zone, west }) => sessionClock(zone, west))

export const SESSION_MAP: StudyDef = {
  id: 'session-color',
  title: 'Session map',
  short: 'Session map',
  overlay: true,
  precision: null,
  inputs: sessions.flatMap(({ key, name, start, end }) => [
    { ...float(`${key}Start`, `${name} start (UTC)`, start, 0, 23.5, 0.5), legend: false },
    { ...float(`${key}End`, `${name} end (UTC)`, end, 0, 24, 0.5), legend: false },
  ]),
  notes: [['intraday', 'Intraday bars only'], ...sessions.map(({ key, name }) => [key, name] as const)],
  compute(bars, inputs, env) {
    if (!env.intervalMs || env.intervalMs >= DAY || env.dayBars)
      return unavailable(bars, 'intraday', 'Intraday bars only')
    const rects: MarkRect[] = []
    sessions.forEach(({ key, name, color }, k) => {
      const start = n(inputs, `${key}Start`)
      const end = n(inputs, `${key}End`)
      const duration = ((end - start + 24) % 24 || 24) * HOUR
      const fill = fade(color, 0.055)
      const border = fade(color, 0.65)
      let previous: number | undefined
      for (let i = 0; i < bars.length; i++) {
        const bar = bars[i]
        const time = clocks[k](bar.time)
        const from = periodStart(time, 'day', start)
        if (time - from >= duration) continue
        if (from !== previous) {
          rects.push({
            from: i,
            to: i,
            top: bar.high,
            bottom: bar.low,
            fill,
            border,
            below: true,
            text: name,
            textId: `study.session-color.text.${key}`,
            textAlign: 'left',
            textTop: true,
          })
          previous = from
        } else extend(rects[rects.length - 1], bar, i)
      }
    })
    return out([], { marks: { rects } })
  },
}

const missing = { key: 'missing', text: 'Incomplete hourly volume' }
const history = { key: 'history', text: 'Need 24 complete hours of volume' }
const zero = { key: 'zero', text: 'Average hourly volume is zero' }

export const VOLUME_HEAT_HOURS: StudyDef = {
  id: 'volume-heat-hours',
  title: 'Volume heat hours',
  short: 'Volume heat hours',
  overlay: true,
  precision: null,
  inputs: [float('threshold', 'Label from (×)', 2, 1, 100, 0.1)],
  notes: [
    ['short', 'Use bars shorter than 1 hour'],
    [history.key, history.text],
    [zero.key, zero.text],
    [missing.key, missing.text],
  ],
  compute(bars, inputs, env) {
    const step = env.intervalMs
    if (!step || step >= HOUR || env.dayBars) return unavailable(bars, 'short', 'Use bars shorter than 1 hour')
    const threshold = n(inputs, 'threshold')
    const rects: MarkRect[] = []
    const notes: (StudyNote | null)[] = []
    const volumes: number[] = []
    let sum = 0
    let previous: number | undefined
    for (let i = 0; i < bars.length;) {
      const from = i
      const first = bars[i]
      const hour = periodKey(first.time, 'h1', 0)
      if (previous !== undefined && hour !== previous + 1) {
        volumes.length = 0
        sum = 0
      }
      previous = hour
      const rect: MarkRect = { from, to: i, top: first.high, bottom: first.low, below: true }
      let volume = 0
      // 非整除周期也按开盘归属，不能把跨整点的一根拆成两份假成交量。
      let valid = first.time < hour * HOUR + step && (from > 0 || first.time === hour * HOUR)
      const baseline = volumes.length < 24 ? history : sum <= 0 ? zero : null
      while (i < bars.length && periodKey(bars[i].time, 'h1', 0) === hour) {
        const bar = bars[i]
        extend(rect, bar, i)
        if (
          !Number.isFinite(bar.volume) ||
          (i > from && (bars[i - 1].gapAfter || bar.time !== bars[i - 1].time + step))
        )
          valid = false
        volume += bar.volume
        notes.push(valid ? baseline : missing)
        i++
      }
      if (!notes[i - 1]) {
        const ratio = volume / (sum / 24)
        const heat = ratio / (1 + ratio)
        rect.fill = fade(AMBER, 0.32 * heat)
        rect.border = fade(AMBER, 0.16 + 0.84 * heat)
        if (ratio >= threshold) {
          rect.text = `${ratio.toFixed(1)}×`
          rect.textTop = true
        }
        rects.push(rect)
      }
      const last = bars[i - 1]
      if (!valid || last.gapAfter || last.time + step < (hour + 1) * HOUR) {
        volumes.length = 0
        sum = 0
      } else {
        if (volumes.length === 24) sum -= volumes.shift()!
        volumes.push(volume)
        sum += volume
      }
    }
    return out([], { marks: { rects }, notes })
  },
}
