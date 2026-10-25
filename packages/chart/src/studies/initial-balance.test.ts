// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '../model/types'
import { resolveInputs, studyDef } from './registry'
import type { StudyInputs } from './types'

const MINUTE = 60_000
const DAY = 86_400_000

/** 一根 30 分钟柱：从 UTC 某天 day 的第 slot 个半小时开始，高 high、低 low。 */
const bar = (day: number, slot: number, high: number, low: number): Bar => ({
  time: day * DAY + slot * 30 * MINUTE,
  open: low,
  high,
  low,
  close: high,
  volume: 1,
})

const run = (bars: Bar[], inputs: StudyInputs = {}) => {
  const def = studyDef('initial-balance')!
  return def.compute(bars, resolveInputs(def, inputs), { tick: 1, visible: null })
}

const prices = (bars: Bar[], inputs: StudyInputs = {}) =>
  run(bars, inputs).marks!.lines!.map((line) => [line.from, line.to, line.price])

describe('初始平衡 IB（照 ATAS InitialBalance.cs）', () => {
  // 第一天：前两根（60 分钟）高 110 / 低 100，第三根冲到 130 也不算进区间；第二天第一根起新会话
  const bars = [bar(1, 0, 105, 100), bar(1, 1, 110, 102), bar(1, 2, 130, 95), bar(2, 0, 210, 200), bar(2, 1, 220, 205)]

  it('前 60 分钟的最高最低是 IBH、IBL，中点 IBM；按区间高度 1、2、3 倍往外延伸；线画满会话，最新的画到右边', () => {
    expect(prices(bars)).toEqual([
      [0, 2, 110],
      [0, 2, 100],
      [0, 2, 105],
      [0, 2, 120],
      [0, 2, 90],
      [0, 2, 130],
      [0, 2, 80],
      [0, 2, 140],
      [0, 2, 70],
      [3, null, 220],
      [3, null, 200],
      [3, null, 210],
      [3, null, 240],
      [3, null, 180],
      [3, null, 260],
      [3, null, 160],
      [3, null, 280],
      [3, null, 140],
    ])
  })

  it('开盘区间的底色只铺区间里的那几根（会话第一根到区间最后一根）', () => {
    const { anchors, bands } = run(bars)
    expect(bands).toHaveLength(1)
    expect(anchors![0].values).toEqual([110, 110, null, 220, 220])
    expect(anchors![1].values).toEqual([100, 100, null, 200, 200])
    expect(run(bars, { openRange: false }).anchors![0].values).toEqual([null, null, null, null, null])
  })

  it('按根数：只算前 N 根；区间长度改成 90 分钟时第三根也算进去', () => {
    expect(prices(bars, { periodType: 'bars', period: 1, extensions: false }).slice(0, 3)).toEqual([
      [0, 2, 105],
      [0, 2, 100],
      [0, 2, 102.5],
    ])
    expect(prices(bars, { period: 90, extensions: false }).slice(0, 2)).toEqual([
      [0, 2, 130],
      [0, 2, 95],
    ])
  })

  it('关掉延伸线只剩三条；倍数是 0 的那条不画；只算最近 1 个会话', () => {
    expect(prices(bars, { extensions: false })).toHaveLength(6)
    expect(prices(bars, { x3: 0 })).toHaveLength(14)
    expect(prices(bars, { days: 1, extensions: false }).map(([from]) => from)).toEqual([3, 3, 3])
  })

  it('自定会话开始：每天 UTC 1 点起新会话，0 点那两根算前一个会话', () => {
    const shifted = [bar(1, 0, 105, 100), bar(1, 1, 110, 102), bar(1, 2, 130, 95), bar(1, 3, 140, 120)]
    expect(prices(shifted, { session: 'custom', sessionStart: 1, extensions: false })).toEqual([
      [0, 1, 110],
      [0, 1, 100],
      [0, 1, 105],
      [2, null, 140],
      [2, null, 95],
      [2, null, 117.5],
    ])
  })
})
