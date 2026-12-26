// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { setDisplayZone } from '../../../time/current'
import { recordedNotes, spanText } from './recorded-text'

const NOW = Date.UTC(2026, 9, 8, 12)
const HOUR = 3_600_000
const base = { at: NOW, from: NOW - 3 * HOUR, filling: false, ended: false, lost: [] }

describe('逐笔补到了哪儿的说法', () => {
  setDisplayZone('utc')
  afterEach(() => setDisplayZone('utc'))

  it('时长：一小时内写分钟，两天内写小时，再长写天', () => {
    expect([30_000, 25 * 60_000, 3.5 * HOUR, 60 * HOUR].map(spanText)).toEqual([
      '1 分钟',
      '25 分钟',
      '3.5 小时',
      '2.5 天',
    ])
  })

  it('还在补、到头了、缺了一段或几段，各说各的；都有就什么也不说', () => {
    expect(recordedNotes(base)).toEqual([])
    expect(recordedNotes({ ...base, filling: true })).toEqual(['逐笔成交已补到 3 小时前，还在后台往回补'])
    expect(recordedNotes({ ...base, from: null, filling: true })).toEqual(['正在补逐笔成交…'])
    const hole = { from: NOW - 2 * HOUR, to: NOW - HOUR }
    expect(recordedNotes({ ...base, filling: true, hole })).toEqual([
      '正在补 10-08 10:00 到 10-08 11:00 的逐笔成交，补完自动画上',
    ])
    expect(recordedNotes({ ...base, ended: true })).toEqual(['10-08 09:00 以前的逐笔成交没有存'])
    const lost = { from: NOW - 2 * HOUR, to: NOW - HOUR }
    expect(recordedNotes({ ...base, lost: [lost] })).toEqual([
      '10-08 10:00 到 10-08 11:00 的成交没录到，补不回来，这一段不画',
    ])
    expect(recordedNotes({ ...base, lost: [lost, lost] })[0]).toContain('有 2 段')
  })
})
