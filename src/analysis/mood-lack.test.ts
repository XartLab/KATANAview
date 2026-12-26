// SPDX-License-Identifier: AGPL-3.0-only
import { MOOD_LACK } from '@katanaview/market/cn-pools-derived'
import { describe, expect, it } from 'vite-plus/test'
import { unavailable } from './format'
import { moodLack, tableLack } from './mood-lack'

const table = (emotionScore: number | null, incomplete?: string) => ({
  dataset: 'cn.sentiment',
  rows: [{ date: '2026-12-25', limitUp: 24, emotionScore }],
  source: { provider: 'eastmoney', fallback: false, ...(incomplete ? { incomplete } : {}) },
})

describe('情绪分为什么没有', () => {
  it('有分就不说；表还没到、全市场行情还在取，是取数中', () => {
    expect(moodLack(table(28))).toBeNull()
    expect(moodLack(undefined)?.kind).toBe('loading')
    expect(moodLack(table(null, `cn.broken: 少 1 只; ${MOOD_LACK.loading}（约两三分钟）`))?.kind).toBe('loading')
  })
  it('往日没有、没取到，各写各的，原因留着', () => {
    expect(moodLack(table(null, `全市场行情是 2026-12-25 的，${MOOD_LACK.past}`))?.kind).toBe('past')
    expect(moodLack(table(null, '全市场行情没取到：超时'))).toEqual({
      kind: 'failed',
      detail: '全市场行情没取到：超时',
    })
    expect(moodLack({ unavailable: '上游超时' })?.kind).toBe('failed')
  })

  it('整张表没有：还在取、那天没存过、没取到分开写', () => {
    expect(tableLack(undefined)?.kind).toBe('loading')
    expect(tableLack(unavailable('那天没存', undefined, true))?.kind).toBe('past')
    expect(tableLack(unavailable('上游 502'))?.kind).toBe('failed')
    expect(tableLack({ rows: [{ rising: 1 }] })).toBeNull()
  })
})
