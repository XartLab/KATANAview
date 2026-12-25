// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetRow, DatasetTable } from '@katanaview/market/wire/dataset'
import { describe, expect, it } from 'vite-plus/test'
import { createLadderExtras } from './ladder-extras.ts'

const table = (rows: DatasetRow[]): DatasetTable => ({
  dataset: 'x',
  asOf: 0,
  availableAt: 0,
  source: { provider: 'x', fallback: false },
  rows,
})
const reasons = table([
  { symbol: 'a', reasons: '摘帽+机器人', firstSealedAt: 1 },
  { symbol: 'b', reasons: '机器人+算力', firstSealedAt: 2 },
  { symbol: 'c', reasons: '白酒+消费', firstSealedAt: 3 },
])
const trails = table([
  { symbol: 'a', limitPercent: 10, trail: '[[0,5,1],[10,0,2]]' },
  { symbol: 'b', limitPercent: 10, trail: '[[0,5,1],[20,2,2]]' },
])

describe('梯队每只票另带的三样', () => {
  it('题材取今天涨停最多的那个，一样多取写在前面的；原因全文照旧', async () => {
    const extras = await createLadderExtras({ reasons: async () => reasons, trails: async () => trails })('2026-12-25')
    expect(Object.fromEntries(extras.themes!)).toEqual({ a: '机器人', b: '机器人', c: '白酒' })
    expect(extras.reasons!.get('a')).toBe('摘帽+机器人')
  })

  it('分时小图画到这张表最后一分钟：封住以后没再写的分钟补成涨停', async () => {
    const { sparks } = await createLadderExtras({ reasons: async () => reasons, trails: async () => trails })('d')
    expect(sparks!.get('a')).toHaveLength(5)
    expect(sparks!.get('a')!.at(-1)).toBe(10)
    expect(sparks!.get('a')![0]).toBeCloseTo(4.76)
  })

  it('等不及的、取不到的那样空着，不连累别的', async () => {
    const never = () => new Promise<DatasetTable>(() => {})
    const late = await createLadderExtras({ reasons: async () => reasons, trails: never, patience: 5 })('d')
    expect(late.sparks!.size).toBe(0)
    expect(late.themes!.size).toBe(3)
    expect(late.missing).toEqual(['intraday lines'])
    const broken = await createLadderExtras({
      reasons: () => Promise.reject(new Error('x')),
      trails: async () => trails,
    })('d')
    expect(broken.themes!.size).toBe(0)
    expect(broken.sparks!.size).toBe(2)
    expect(broken.missing).toEqual(['themes and reasons'])
  })
})
