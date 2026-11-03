// SPDX-License-Identifier: AGPL-3.0-only
import { textOf } from './wire/message'
import { describe, expect, it } from 'vite-plus/test'
import { frameLabel, frameMs, parseFrame } from './frames'
import { bucketEnd, bucketRule, bucketStart } from './resample'

// 对拍：周期模型（#225 PR 1）换掉了桶规则的写法，现有预设周期的桶必须和换之前一模一样。
// 下面是换之前的实现（resample.ts、sim-market.ts 的周期表、应用里 shared.ts 的 TIMEFRAME_MS 与 replay.ts 的 barOpenAt）原样冻结的一份，
// 只在这里当对照用；新实现与它在所有预设 × 大量随机时刻上逐个相等。

type OldRule =
  | { kind: 'seconds' }
  | { kind: 'minutes'; size: number }
  | { kind: 'weeks' }
  | { kind: 'months'; size: number }
const OLD_DAY = 86_400_000
const OLD_WEEK = 7 * OLD_DAY
const OLD_MONDAY = 4 * OLD_DAY

function oldStart(time: number, rule: OldRule): number {
  if (rule.kind === 'seconds') return Math.floor(time / 1000) * 1000
  if (rule.kind === 'minutes') {
    const span = rule.size * 60_000
    return Math.floor(time / span) * span
  }
  if (rule.kind === 'weeks') return Math.floor((time - OLD_MONDAY) / OLD_WEEK) * OLD_WEEK + OLD_MONDAY
  const date = new Date(time)
  const month = date.getUTCMonth()
  return Date.UTC(date.getUTCFullYear(), month - (month % rule.size), 1)
}

function oldEnd(start: number, rule: OldRule): number {
  if (rule.kind === 'seconds') return start + 1000
  if (rule.kind === 'minutes') return start + rule.size * 60_000
  if (rule.kind === 'weeks') return start + OLD_WEEK
  const date = new Date(start)
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + rule.size, 1)
}

const minutes = (size: number): OldRule => ({ kind: 'minutes', size })
/** 换之前 sim-market.ts 的 FRAMES 表（分钟桶按 epoch 对齐）。 */
const OLD_FRAMES: Record<string, OldRule> = {
  S1: { kind: 'seconds' },
  M1: minutes(1),
  M2: minutes(2),
  M3: minutes(3),
  M5: minutes(5),
  M10: minutes(10),
  M15: minutes(15),
  M30: minutes(30),
  M45: minutes(45),
  H1: minutes(60),
  H2: minutes(120),
  H4: minutes(240),
  H6: minutes(360),
  H8: minutes(480),
  H12: minutes(720),
  D: minutes(1440),
  D3: minutes(4320),
  W: { kind: 'weeks' },
  MN: { kind: 'months', size: 1 },
  MN3: { kind: 'months', size: 3 },
  Y: { kind: 'months', size: 12 },
}
/** 换之前 shared.ts 的 TIMEFRAME_MS。 */
const OLD_MS: Record<string, number> = {
  S1: 1000,
  M1: 60_000,
  M2: 120_000,
  M3: 180_000,
  M5: 300_000,
  M10: 600_000,
  M15: 900_000,
  M30: 1_800_000,
  M45: 2_700_000,
  H1: 3_600_000,
  H2: 7_200_000,
  H4: 14_400_000,
  H6: 21_600_000,
  H8: 28_800_000,
  H12: 43_200_000,
  D: OLD_DAY,
  D3: 3 * OLD_DAY,
  W: OLD_WEEK,
}
/** 换之前 shared.ts 的 TIMEFRAMES 的名字。 */
const OLD_LABELS: Record<string, string> = {
  S1: '1 秒',
  M1: '1 分钟',
  M2: '2 分钟',
  M3: '3 分钟',
  M5: '5 分钟',
  M10: '10 分钟',
  M15: '15 分钟',
  M30: '30 分钟',
  M45: '45 分钟',
  H1: '1 小时',
  H2: '2 小时',
  H4: '4 小时',
  H6: '6 小时',
  H8: '8 小时',
  H12: '12 小时',
  D: '1 日',
  D3: '3 日',
  W: '1 周',
  MN: '1 月',
  MN3: '3 月',
  Y: '1 年',
}

/** 定种子的随机数，每次跑都是同一批时刻。 */
function random(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}

const FROM = Date.UTC(2015, 0, 1)
const TO = Date.UTC(2032, 0, 1)
const RANDOM_TIMES = 20_000

describe('预设周期的桶：新旧实现逐个对拍', () => {
  for (const [id, old] of Object.entries(OLD_FRAMES)) {
    it(`${id}：${RANDOM_TIMES} 个随机时刻加每个桶边界前后，桶的起止都相同`, () => {
      const rule = bucketRule(parseFrame(id)!)
      const next = random(id.split('').reduce((sum, char) => sum * 31 + char.charCodeAt(0), 7))
      const times: number[] = []
      for (let i = 0; i < RANDOM_TIMES; i += 1) times.push(Math.floor(FROM + next() * (TO - FROM)))
      // 边界上最容易错：随机挑一些桶，试它的起点、起点前 1 毫秒、终点、终点前 1 毫秒。
      for (let i = 0; i < 2000; i += 1) {
        const start = oldStart(times[i], old)
        const end = oldEnd(start, old)
        times.push(start, start - 1, end, end - 1)
      }
      let checked = 0
      for (const time of times) {
        const start = oldStart(time, old)
        expect(bucketStart(time, rule), `${id} @ ${new Date(time).toISOString()} 起点`).toBe(start)
        expect(bucketEnd(start, rule), `${id} @ ${new Date(time).toISOString()} 终点`).toBe(oldEnd(start, old))
        checked += 1
      }
      expect(checked).toBe(RANDOM_TIMES + 8000)
    })
  }

  it('毫秒数和名字也和换之前一样；月与年没有毫秒数', () => {
    for (const id of Object.keys(OLD_FRAMES)) {
      expect(frameMs(id), id).toBe(OLD_MS[id] ?? null)
      expect(textOf(frameLabel(id)), id).toBe(OLD_LABELS[id])
    }
  })

  it('21 个预设一个不少', () => {
    expect(Object.keys(OLD_FRAMES)).toHaveLength(21)
  })
})
