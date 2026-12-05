// SPDX-License-Identifier: AGPL-3.0-only
// 情绪曲线的金样例（#2703）：cn-emotion-curves.vectors.json 是手算的——每只票的回撤、反弹、涨跌停价按口径一笔一笔算出来，
// 覆盖主板 / 20cm / 北交所 / ST（规则换档前后）/ 新股 / 停牌缺值 / 恰在阈值上 / 没有大面时压力高度为 0 / 昨日连板不知道。
import { describe, expect, it } from 'vite-plus/test'
import { cnEmotionDay, cnLimitPercent, type CnEmotionBar, type CnEmotionOptions } from './cn-emotion-curves'
import vectors from './cn-emotion-curves.vectors.json'

describe('情绪曲线：大面、大肉、压力高度、最新高度', () => {
  it.each(vectors)('$name', ({ rows, options, expected }) => {
    const result = cnEmotionDay(rows as CnEmotionBar[], options as CnEmotionOptions)
    expect({
      latestHeight: result.latestHeight,
      bigLoss: result.bigLoss,
      bigGain: result.bigGain,
      pressureHeight: result.pressureHeight,
    }).toEqual({
      latestHeight: expected.latestHeight,
      bigLoss: expected.bigLoss,
      bigGain: expected.bigGain,
      pressureHeight: expected.pressureHeight,
    })
    expect(result.members.map((member) => member.symbol)).toEqual(expected.members.map((member) => member.symbol))
    result.members.forEach((member, at) => expect(member).toMatchObject(expected.members[at]!))
  })

  it('涨跌幅限制照规则表：主板 10、创业板与科创板 20、北交所 30，主板 ST 2026-07-06 起由 5 改 10', () => {
    expect(cnLimitPercent('main', false, '2026-11-20')).toBe(10)
    expect(cnLimitPercent('chinext', false, '2026-11-20')).toBe(20)
    expect(cnLimitPercent('star', true, '2026-11-20')).toBe(20)
    expect(cnLimitPercent('bse', false, '2026-11-20')).toBe(30)
    expect(cnLimitPercent('main', true, '2026-06-01')).toBe(5)
    expect(cnLimitPercent('main', true, '2026-07-06')).toBe(10)
  })

  it('家数等于清单里对应标记的只数（数与明细是同一份）', () => {
    const result = cnEmotionDay(vectors[0]!.rows as CnEmotionBar[], { date: '2026-11-20' })
    expect(result.members.filter((member) => member.bigLoss)).toHaveLength(result.bigLoss)
    expect(result.members.filter((member) => member.bigGain)).toHaveLength(result.bigGain)
  })
})
