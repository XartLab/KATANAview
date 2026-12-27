// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  excessOf,
  firstDay,
  LABEL_H,
  lookOf,
  placeLabels,
  quadBoards,
  quadOf,
  reachOf,
  spotsOf,
  spread,
  tallyOf,
} from './board-quadrant-model'

const row = (member: string, pcts: (number | null)[], more: Record<string, unknown> = {}) => ({
  member,
  pcts: JSON.stringify(pcts),
  ranks: JSON.stringify(pcts.map(() => 1)),
  signals: '',
  ...more,
})
const flat = (value: number) => Array.from({ length: 10 }, () => value)

describe('板块强弱图', () => {
  it('读行：没有每日涨幅的不要，999 是没上榜，信号拆开', () => {
    const boards = quadBoards([
      row('甲', [0.01, null], { ranks: '[3,999]', signals: 'rising · persistent' }),
      row('坏', [], { pcts: '不是 JSON' }),
      row('空', [null, null]),
    ])
    expect(boards).toEqual([{ name: '甲', signals: ['rising', 'persistent'], days: [0.01, null], ranks: [3, null] }])
    expect([lookOf('5'), lookOf(7), firstDay(5)]).toEqual([5, 10, 7])
  })
  it('横轴是近 N 天累计超额，竖轴是跟 3 天前比；不够天数的不画', () => {
    const boards = quadBoards([row('强', flat(0.02)), row('弱', flat(0))])
    const excess = excessOf(boards, 10)
    expect(excess[0]![0]).toBeCloseTo(0.01)
    const spots = spotsOf(excess, 5)
    expect(spots[0]!.map((spot) => spot !== null)).toEqual([...flat(0)].map((_, day) => day >= firstDay(5)))
    expect(spots[0]![9]!.x).toBeCloseTo(0.05)
    expect(spots[0]![9]!.y).toBeCloseTo(0)
  })
  it('四个象限；第二天平均只算有第二天的', () => {
    expect([
      quadOf({ x: 1, y: 1 }),
      quadOf({ x: 1, y: -1 }),
      quadOf({ x: -1, y: -1 }),
      quadOf({ x: -1, y: 1 }),
    ]).toEqual(['lead', 'fade', 'lag', 'turn'])
    const excess = [
      [0, 0, 0.03],
      [0, 0, -0.01],
    ]
    const spots = [
      [null, { x: 1, y: 1 }, { x: 1, y: 1 }],
      [null, { x: 1, y: 1 }, { x: -1, y: -1 }],
    ]
    const tally = tallyOf(spots, excess, 2)
    expect(tally.lead.count).toBe(1)
    expect(tally.lead.next).toBeCloseTo(0.01)
    expect(tally.lag).toEqual({ count: 1, next: null })
    expect(reachOf(spots)).toEqual({ x: 1, y: 1 })
    expect(reachOf([])).toEqual({ x: 1, y: 1 })
    // 一百个里最远的两个贴边，不把刻度撑大。
    const many = [Array.from({ length: 100 }, (_, i) => ({ x: i < 98 ? 0.1 : 9, y: -0.2 }))]
    expect(reachOf(many)).toEqual({ x: 0.1, y: 0.2 })
    expect([spread(9, 0.1), spread(-0.1, 0.1), spread(0, 1)]).toEqual([1, -1, 0])
  })
  it('名字让开拖柄：右边被挡就换到左边', () => {
    const dot = [{ index: 0, x: 60, y: 30, width: 40 }]
    const size = { width: 120, height: 60 }
    expect(placeLabels(dot, size)[0]!.left).toBe(67)
    expect(placeLabels(dot, size, { x: 100, y: 34, half: 8 })[0]!.left).toBe(13)
    expect(placeLabels(dot, size, undefined, [{ left: 90, top: 30, width: 40 }])[0]!.left).toBe(13)
  })
  it('名字不叠、不出边；放不下的不挂', () => {
    const size = { width: 120, height: 60 }
    const dots = Array.from({ length: 12 }, (_, index) => ({ index, x: 60, y: 30, width: 40 }))
    const labels = placeLabels(dots, size)
    expect(labels.length).toBe(4)
    for (const a of labels) {
      expect(a.left).toBeGreaterThanOrEqual(0)
      expect(a.left + a.width).toBeLessThanOrEqual(size.width)
      for (const b of labels)
        if (a !== b)
          expect(a.left + a.width <= b.left || b.left + b.width <= a.left || Math.abs(a.top - b.top) >= LABEL_H).toBe(
            true,
          )
    }
  })
})
