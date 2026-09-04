// lib/tpo-profile.test.ts —— Phase 4.2 TPO profile 纯函数确定性单测。
// 验证字母格与手算一致、POC 行正确、bracketsPerBar 可配、tick 分桶正确。

import { describe, expect, it } from 'vitest'
import { bracketLetter, buildTpo, type TpoEvent } from './tpo-profile'

describe('bracketLetter', () => {
  it('0..25 映射到 A..Z', () => {
    expect(bracketLetter(0)).toBe('A')
    expect(bracketLetter(1)).toBe('B')
    expect(bracketLetter(25)).toBe('Z')
  })

  it('超过 26 段用双字母（AA/AB…ZZ）', () => {
    expect(bracketLetter(26)).toBe('AA')
    expect(bracketLetter(27)).toBe('AB')
    expect(bracketLetter(51)).toBe('AZ') // 0-based 51 = Excel 列 52 = AZ
    expect(bracketLetter(701)).toBe('ZZ')
  })

  it('非法下标返回空串', () => {
    expect(bracketLetter(-1)).toBe('')
    expect(bracketLetter(1.5)).toBe('')
    expect(bracketLetter(NaN)).toBe('')
  })
})

describe('buildTpo 字母格与手算一致', () => {
  it('3 个 bracket 的字母格与逐档手算一致，POC=最大 count 价位', () => {
    // bracket 0（time 0-59）：price 100、101
    // bracket 1（time 60-119）：price 100、102
    // bracket 2（time 120-179）：price 100、101
    const events: TpoEvent[] = [
      { time: 0, price: 100 },
      { time: 0, price: 101 },
      { time: 60, price: 100 },
      { time: 60, price: 102 },
      { time: 120, price: 100 },
      { time: 120, price: 101 },
    ]
    const p = buildTpo(events, 1, 1)
    expect(p.bracketCount).toBe(3)
    expect(p.letters).toEqual(['A', 'B', 'C'])
    // 价格行降序：102 / 101 / 100
    expect(p.rows.map((r) => r.price)).toEqual([102, 101, 100])
    expect(p.rows[0].letters).toBe('B') // 102 只出现在 bracket 1
    expect(p.rows[1].letters).toBe('AC') // 101 出现在 bracket 0、2
    expect(p.rows[2].letters).toBe('ABC') // 100 三个 bracket 都在
    expect(p.rows[2].count).toBe(3)
    expect(p.pocPrice).toBe(100)
    expect(p.maxCount).toBe(3)
    expect(p.rows[2].isPoc).toBe(true)
  })

  it('同一 bracket 内同一价位重复事件只算一个字母（去重）', () => {
    const p = buildTpo(
      [
        { time: 0, price: 100 },
        { time: 0, price: 100 },
        { time: 0, price: 100 },
        { time: 60, price: 100 },
      ],
      1,
      1,
    )
    expect(p.rows).toHaveLength(1)
    expect(p.rows[0].count).toBe(2)
    expect(p.rows[0].letters).toBe('AB')
  })
})

describe('buildTpo POC 行正确', () => {
  it('唯一最大 count → 该价位为 POC', () => {
    const p = buildTpo(
      [
        { time: 0, price: 100 },
        { time: 60, price: 100 },
        { time: 120, price: 100 },
        { time: 0, price: 101 },
        { time: 60, price: 101 },
        { time: 0, price: 102 },
      ],
      1,
      1,
    )
    expect(p.maxCount).toBe(3)
    expect(p.pocPrice).toBe(100)
  })

  it('并列 max count 时取价格最接近盘中点的价位', () => {
    // price 100 (count 2)、102 (count 2)、104 (count 1)；中点 (100+104)/2=102 → POC=102
    const tie = buildTpo(
      [
        { time: 0, price: 100 },
        { time: 60, price: 100 },
        { time: 0, price: 102 },
        { time: 60, price: 102 },
        { time: 0, price: 104 },
      ],
      1,
      1,
    )
    expect(tie.pocPrice).toBe(102)
    expect(tie.rows.find((r) => r.price === 102)?.isPoc).toBe(true)
  })

  it('并列 max count 且距中点等距时取较低价', () => {
    // price 100 (count 2)、101 (count 2)；中点 100.5，两者等距 → 取低价 100
    const low = buildTpo(
      [
        { time: 0, price: 100 },
        { time: 60, price: 100 },
        { time: 0, price: 101 },
        { time: 60, price: 101 },
      ],
      1,
      1,
    )
    expect(low.pocPrice).toBe(100)
  })
})

describe('buildTpo bracketsPerBar 可配', () => {
  it('bracketsPerBar=2 时两根 1 分钟 bar 归为一个字母段', () => {
    // bracketSeconds = 120
    // time 0、60 → bracket 0（0..119）→ price 100
    // time 120        → bracket 1（120..239）→ price 101
    const p = buildTpo(
      [
        { time: 0, price: 100 },
        { time: 60, price: 100 },
        { time: 120, price: 101 },
      ],
      1,
      2,
    )
    expect(p.bracketCount).toBe(2)
    expect(p.letters).toEqual(['A', 'B'])
    expect(p.rows.find((r) => r.price === 100)?.letters).toBe('A')
    expect(p.rows.find((r) => r.price === 101)?.letters).toBe('B')
    // 两行 count 都是 1，POC 并列 → 距中点 100.5 等距 → 取低价 100
    expect(p.pocPrice).toBe(100)
  })

  it('bracketsPerBar 非整数向下取整', () => {
    const a = buildTpo([{ time: 0, price: 100 }, { time: 60, price: 100 }, { time: 120, price: 101 }], 1, 2.9)
    const b = buildTpo([{ time: 0, price: 100 }, { time: 60, price: 100 }, { time: 120, price: 101 }], 1, 2)
    expect(a.bracketCount).toBe(b.bracketCount)
  })
})

describe('buildTpo tick 分桶', () => {
  it('价格按 tick 对齐分桶（100.4/100.6 → 100.5）', () => {
    const p = buildTpo(
      [
        { time: 0, price: 100.4 },
        { time: 60, price: 100.6 },
        { time: 120, price: 101.0 },
      ],
      0.5,
      1,
    )
    expect(p.rows.map((r) => r.price)).toEqual([101, 100.5])
    const mid = p.rows.find((r) => r.price === 100.5)!
    expect(mid.count).toBe(2)
    expect(mid.letters).toBe('AB')
    expect(p.pocPrice).toBe(100.5)
  })

  it('tick 非有限或 <=0 → 空 profile', () => {
    const events: TpoEvent[] = [{ time: 0, price: 100 }]
    expect(buildTpo(events, 0, 1).rows).toEqual([])
    expect(buildTpo(events, NaN, 1).rows).toEqual([])
    expect(buildTpo(events, -1, 1).rows).toEqual([])
    expect(buildTpo(events, Infinity, 1).rows).toEqual([])
  })
})

describe('buildTpo 边界', () => {
  it('空事件 → 空 profile', () => {
    const p = buildTpo([], 1, 1)
    expect(p.rows).toEqual([])
    expect(p.pocPrice).toBeNull()
    expect(p.maxCount).toBe(0)
    expect(p.bracketCount).toBe(0)
    expect(p.letters).toEqual([])
  })

  it('非有限/非正价格与非法时间被跳过', () => {
    const p = buildTpo(
      [
        { time: 0, price: 100 },
        { time: NaN, price: 100 },
        { time: 0, price: NaN },
        { time: 0, price: -5 },
        { time: Infinity, price: 100 },
      ],
      1,
      1,
    )
    expect(p.rows).toHaveLength(1)
    expect(p.rows[0].price).toBe(100)
    expect(p.rows[0].count).toBe(1)
  })

  it('全部事件同一时刻 → 单 bracket', () => {
    const p = buildTpo(
      [
        { time: 100, price: 100 },
        { time: 100, price: 101 },
        { time: 100, price: 102 },
      ],
      1,
      1,
    )
    expect(p.bracketCount).toBe(1)
    expect(p.letters).toEqual(['A'])
    expect(p.rows.every((r) => r.letters === 'A')).toBe(true)
    // 三行 count 均 1，中点 101 → POC=101
    expect(p.pocPrice).toBe(101)
  })

  it('超过 26 段时行 letters 用双字母且长度正确', () => {
    const events: TpoEvent[] = []
    for (let i = 0; i < 30; i++) events.push({ time: i * 60, price: 100 })
    const p = buildTpo(events, 1, 1)
    expect(p.bracketCount).toBe(30)
    expect(p.letters[0]).toBe('A')
    expect(p.letters[25]).toBe('Z')
    expect(p.letters[26]).toBe('AA')
    expect(p.letters[27]).toBe('AB')
    expect(p.rows).toHaveLength(1)
    expect(p.rows[0].count).toBe(30)
    // 30 段字母：A..Z（26 个单字母）+ AA/AB/AC/AD（4 个双字母）→ 串长 34
    expect(p.rows[0].letters).toBe('ABCDEFGHIJKLMNOPQRSTUVWXYZAAABACAD')
  })
})
