// SPDX-License-Identifier: AGPL-3.0-only
// 快照一行的涨跌停与涨跌档（#3129）：cn-snapshot-limit.vectors.json 是手算的金样例，每条的 note 写了推导；这里逐条对上。
import { describe, expect, it } from 'vite-plus/test'
import {
  CHANGE_BANDS,
  changeBand,
  snapshotLimit,
  snapshotLimitPercent,
  type SnapshotLimitRow,
} from './cn-snapshot-limit'
import vectors from './cn-snapshot-limit.vectors.json'

describe('快照的涨跌停与涨跌档（金样例）', () => {
  it.each(vectors.cases)('$note', ({ at, row, percent, limit, band }) => {
    const time = Date.parse(at)
    const input = row as SnapshotLimitRow
    expect(snapshotLimitPercent(input, time)).toBe(percent)
    expect(snapshotLimit(input, time)).toBe(limit)
    expect(changeBand(input, time)).toBe(band)
  })

  it('七档按从涨停到跌停排', () =>
    expect(CHANGE_BANDS).toEqual(['limitUp', 'bigUp', 'smallUp', 'flat', 'smallDown', 'bigDown', 'limitDown']))
})
