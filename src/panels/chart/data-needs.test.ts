// SPDX-License-Identifier: AGPL-3.0-only
import type { Datafeed } from '@katanaview/chart'
import { describe, expect, it } from 'vite-plus/test'
import { dataHave, missingNeeds } from './data-needs'
import { needOf } from './indicators/indicator-needs'
import { indicatorDef, PRESETS } from './indicators/indicators'

const feed = (parts: Partial<Datafeed>): Datafeed => parts as Datafeed

describe('指标组合要的数据（#1653）', () => {
  it('逐笔要能取历史并订实时，只有一半不算有', () => {
    const none = dataHave(feed({}), false)
    expect(none).toEqual({ tape: false, 'open-interest': false })
    expect(dataHave(feed({ subscribeTrades: () => () => {} }), false).tape).toBe(false)
    expect(dataHave(feed({ getTrades: async () => [], subscribeTrades: () => () => {} }), false).tape).toBe(true)
    expect(dataHave(feed({}), true)['open-interest']).toBe(true)
  })
  it('缺什么按要的列出；数据源没连（have 是 null）全缺', () => {
    expect(missingNeeds(['tape', 'open-interest'], dataHave(feed({}), true))).toEqual(['tape'])
    expect(missingNeeds(['tape', 'open-interest'], null)).toEqual(['tape', 'open-interest'])
    expect(missingNeeds([], null)).toEqual([])
  })
  it('哪些内置组合要什么：大单追踪要逐笔，经典技术不要', () => {
    const needsOf = (id: string) => [
      ...new Set(PRESETS.find((item) => item.id === id)!.refs.flatMap((ref) => needOf(indicatorDef(ref)!) ?? [])),
    ]
    expect(needsOf('big-money')).toEqual(['tape'])
    expect(needsOf('classic')).toEqual([])
  })
})
