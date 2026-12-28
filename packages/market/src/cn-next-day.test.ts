// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { indexDayRow, judgeValue, type DayClose, type NextDayCompare } from './cn-next-day'
import type { DatasetRow } from './wire/dataset'
import vectors from './cn-next-day.vectors.json'

// 明日验证判定的金样例（#2755）：输入表 + 条件 → 判定、实际数、差多少。以后换实现（Rust 化）照这份逐条对。

type JudgeVector = {
  name: string
  table: { keyField: string | null; rows: DatasetRow[] }
  check: { key?: string; column: string; op: NextDayCompare; threshold: number }
  expect: { verdict: string; actual: number | null; diff?: number; reason?: string }
}
type DayVector = { name: string; bars: DayClose[]; date: string; expect: ReturnType<typeof indexDayRow> }

describe('判一条明日验证', () => {
  it.each(vectors.judge as JudgeVector[])('$name', ({ table, check, expect: want }) => {
    const outcome = judgeValue(table, { keyField: table.keyField, ...check })
    expect(outcome.verdict).toBe(want.verdict)
    expect(outcome.actual).toBe(want.actual)
    if (outcome.verdict === 'void') expect(outcome.reason).toBe(want.reason)
    else expect(outcome.diff).toBe(want.diff)
  })
})

describe('指数那天的日 K 读数', () => {
  it.each(vectors.indexDay as DayVector[])('$name', ({ bars, date, expect: want }) => {
    expect(indexDayRow(bars, date)).toEqual(want)
  })
})
