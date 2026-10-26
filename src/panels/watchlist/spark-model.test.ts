// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import { describe, expect, it } from 'vite-plus/test'
// 载入就切到源语言（中文），文案函数才取得到字。
import '../../i18n/i18n'
import {
  SPARK_INTERVAL_MS,
  SPARK_LIMIT,
  SPARK_SPAN_MS,
  shapeSpark,
  sparkKey,
  sparkNote,
  sparkSummary,
  sparkTone,
  sparkValues,
} from './spark-model'

// 自选「走势」列的数据整形与取不到时写的原因（#704）。

const NOW = Date.UTC(2026, 9, 8, 3, 0)
const bar = (time: number, close: number): Bar => ({ time, open: close, high: close, low: close, close, volume: 1 })

describe('走势列的数据', () => {
  it('15 分钟 K 线，要 24 小时外加几根余量', () => {
    expect(SPARK_SPAN_MS / SPARK_INTERVAL_MS).toBe(96)
    expect(SPARK_LIMIT).toBeGreaterThan(96)
  })

  it('只留最近 24 小时的收盘价，从旧到新（数据源给的乱序也排好）', () => {
    const bars = [
      bar(NOW - 15 * 60_000, 12),
      bar(NOW - SPARK_SPAN_MS, 1), // 正好 24 小时前开盘：不在窗口里
      bar(NOW - 30 * 60_000, 11),
      bar(NOW, 13),
      bar(NOW + 15 * 60_000, 99), // 数据源时钟之后的不要
    ]
    expect(shapeSpark(bars, NOW)).toEqual({ kind: 'ready', closes: [11, 12, 13] })
  })

  it('不到两根画不成线：没有数据', () => {
    expect(shapeSpark([], NOW)).toEqual({ kind: 'none', reason: 'no-data' })
    expect(shapeSpark([bar(NOW, 1)], NOW)).toEqual({ kind: 'none', reason: 'no-data' })
    expect(shapeSpark([bar(NOW - 60_000, Number.NaN), bar(NOW, 1)], NOW)).toEqual({ kind: 'none', reason: 'no-data' })
  })

  it('最后一点换成实时现价；没有现价照原样', () => {
    expect(sparkValues([1, 2, 3], 3.5)).toEqual([1, 2, 3.5])
    expect(sparkValues([1, 2, 3], null)).toEqual([1, 2, 3])
    expect(sparkValues([1, 2, 3], Number.NaN)).toEqual([1, 2, 3])
  })

  it('涨跌色按头尾', () => {
    expect(sparkTone([1, 3, 2])).toBe('up')
    expect(sparkTone([3, 1, 2])).toBe('down')
    expect(sparkTone([2, 5, 2])).toBe('flat')
  })

  it('同一根 15 分钟 K 线里 key 不变，跨进下一根就变（重取）', () => {
    const start = Math.floor(NOW / SPARK_INTERVAL_MS) * SPARK_INTERVAL_MS
    expect(sparkKey('service:sim', 'A@sim', start)).toBe(
      sparkKey('service:sim', 'A@sim', start + SPARK_INTERVAL_MS - 1),
    )
    expect(sparkKey('service:sim', 'A@sim', start)).not.toBe(
      sparkKey('service:sim', 'A@sim', start + SPARK_INTERVAL_MS),
    )
    expect(sparkKey('service:sim', 'A@sim', start)).not.toBe(sparkKey('service:sim', 'B@sim', start))
  })
})

describe('取不到时写原因（#442 的约定）', () => {
  it('每种原因都有短字和一句长的，不是「—」', () => {
    const notes = [
      sparkNote({ kind: 'none', reason: 'no-source' }),
      sparkNote({ kind: 'none', reason: 'no-data' }),
      sparkNote({ kind: 'none', reason: 'failed', message: '上游超时' }),
    ]
    for (const note of notes) {
      expect(note.short).not.toBe('')
      expect(note.short).not.toBe('—')
      expect(note.long.length).toBeGreaterThan(note.short.length)
    }
    expect(notes[0].short).toBe('未连接')
    expect(notes[2].long).toContain('上游超时')
  })

  it('还在取写「…」', () => {
    expect(sparkNote(null).short).toBe('…')
  })

  it('读屏的一句写从多少到多少和涨跌', () => {
    expect(sparkSummary([100, 110], 2)).toBe('最近 24 小时走势：从 100.00 到 110.00，+10.00%')
  })
})
