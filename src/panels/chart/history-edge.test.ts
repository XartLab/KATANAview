// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { ASHARE_SOURCE, historyEdgeNotes, minuteRoutedAway } from './history-edge'

/** 说明里的日期用不断行的连字符（U+2011）。 */
const day = (date: string) => date.replaceAll('-', '\u2011')

// 往回翻到头时状态牌上的说明（#3031）：只对内置 A 股公开数据的分钟线说，写东方财富最早到哪天（北京时间的日期）和怎么补。

const note = { id: 'service.ashare.note', message: '腾讯、东方财富……' }
const routed = (capability: string) => ({
  id: 'service.ashare.note.join',
  message: '{head}；{tail}',
  values: {
    head: note,
    tail: {
      id: 'service.ashare.note.route',
      message: '{capability} ← {source}',
      values: { capability: { id: capability, message: '' }, source: '本地通达信' },
    },
  },
})
/** 2026-09-03 09:30（北京）：UTC 还是 09-03 01:30。 */
const FIRST = Date.parse('2026-09-03T09:30:00+08:00')
const base = { source: { id: ASHARE_SOURCE, note }, interval: 'M5', exhausted: true, first: FIRST }

describe('分钟线往回翻到头的说明', () => {
  it('A 股公开数据的分钟线到头了：写东方财富最早到哪天，再写可接本地通达信', () => {
    const notes = historyEdgeNotes(base)
    expect(notes).toHaveLength(2)
    expect(notes![0]).toContain('东方财富')
    expect(notes![0]).toContain(day('2026-09-03'))
    expect(notes![1]).toContain('通达信')
  })

  it('日期按北京时间：北京 08:00 之前的那一刻在 UTC 还是前一天', () => {
    const notes = historyEdgeNotes({ ...base, first: Date.parse('2026-09-03T07:59:00+08:00') })
    expect(notes![0]).toContain(day('2026-09-03'))
  })

  it('还没到头、没有柱、日线、别的数据源、非时间柱：不说', () => {
    expect(historyEdgeNotes({ ...base, exhausted: false })).toBeNull()
    expect(historyEdgeNotes({ ...base, first: null })).toBeNull()
    expect(historyEdgeNotes({ ...base, interval: 'D' })).toBeNull()
    expect(historyEdgeNotes({ ...base, interval: null })).toBeNull()
    expect(historyEdgeNotes({ ...base, source: { id: 'service:sim', note } })).toBeNull()
    expect(historyEdgeNotes({ ...base, source: null })).toBeNull()
  })

  it('分钟K换到了别的源（note 里有「分钟K ← …」）：那边到头不是东方财富的事，不说；换的是日K照说', () => {
    expect(minuteRoutedAway(routed('service.ashare.cap.minute'))).toBe(true)
    expect(minuteRoutedAway(routed('service.ashare.cap.daily'))).toBe(false)
    expect(minuteRoutedAway(note)).toBe(false)
    expect(minuteRoutedAway('纯文字')).toBe(false)
    expect(
      historyEdgeNotes({ ...base, source: { id: ASHARE_SOURCE, note: routed('service.ashare.cap.minute') } }),
    ).toBeNull()
    expect(
      historyEdgeNotes({ ...base, source: { id: ASHARE_SOURCE, note: routed('service.ashare.cap.daily') } }),
    ).not.toBeNull()
  })
})
