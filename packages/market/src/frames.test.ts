// SPDX-License-Identifier: AGPL-3.0-only
import { textOf } from './wire/message'
import { describe, expect, it } from 'vite-plus/test'
import { canonicalFrame, compareFrames, frameId, frameLabel, frameMs, parseFrame, type Frame } from './frames'
import { bucketEnd, bucketRule, bucketStart } from './resample'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const at = (text: string) => Date.parse(`${text}Z`)
const rule = (id: string) => bucketRule(parseFrame(id)!)

describe('周期 id', () => {
  it('预设的 id 都能解析，并且原样写回', () => {
    for (const id of ['S1', 'M1', 'M45', 'H1', 'H12', 'D', 'D3', 'W', 'MN', 'MN3', 'Y'])
      expect(frameId(parseFrame(id)!)).toBe(id)
  })

  it('任意合法的「单位 + 数字」都能解析', () => {
    expect(parseFrame('S45')).toEqual({ unit: 'S', n: 45 })
    expect(parseFrame('M7')).toEqual({ unit: 'M', n: 7 })
    expect(parseFrame('H3')).toEqual({ unit: 'H', n: 3 })
    expect(parseFrame('D2')).toEqual({ unit: 'D', n: 2 })
    expect(parseFrame('W2')).toEqual({ unit: 'W', n: 2 })
    expect(parseFrame('MN6')).toEqual({ unit: 'MN', n: 6 })
    expect(parseFrame('Y')).toEqual({ unit: 'MN', n: 12 })
  })

  it('一个周期只有一种写法：等价的、带前导零的、缺数字的都不是 id', () => {
    for (const id of [
      'M60',
      'M120',
      'M1440',
      'H24',
      'H48',
      'S60',
      'D1',
      'D7',
      'D14',
      'W1',
      'MN1',
      'MN12',
      'M',
      'H',
      'S',
    ])
      expect(parseFrame(id), id).toBeNull()
    for (const id of ['M07', 'M0', 'X9', '', 'm5', 'M5 ', ' M5', 'M5.5', 'M-5', 'Y1', 'Y2', 'MN0', 'D0', 'M1e3'])
      expect(parseFrame(id), id).toBeNull()
  })

  it('上限：秒 1–299（#2307）、分 1–1439、时 1–23、日 1–365、周 1–52、月 1–120', () => {
    expect(parseFrame('S59')).not.toBeNull()
    expect(parseFrame('S90')).not.toBeNull()
    expect(parseFrame('S299')).not.toBeNull()
    expect(parseFrame('M1439')).not.toBeNull()
    expect(parseFrame('H23')).not.toBeNull()
    expect(parseFrame('D365')).not.toBeNull()
    expect(parseFrame('W52')).not.toBeNull()
    expect(parseFrame('MN120')).not.toBeNull()
    for (const id of ['S301', 'S300', 'M1441', 'H25', 'D366', 'D371', 'W53', 'MN121', 'M99999999999999999999'])
      expect(parseFrame(id), id).toBeNull()
  })
})

describe('等价规范化', () => {
  const id = (unit: Frame['unit'], n: number) => {
    const frame = canonicalFrame(unit, n)
    return frame && frameId(frame)
  }

  it('60 秒 = 1 分钟，60 分钟 = 1 小时，24 小时 = 1 日，7 日 = 1 周，12 月 = 1 年', () => {
    expect(id('S', 60)).toBe('M1')
    expect(id('M', 60)).toBe('H1')
    expect(id('H', 24)).toBe('D')
    expect(id('D', 7)).toBe('W')
    expect(id('MN', 12)).toBe('Y')
  })

  it('整倍数也并上去，一路并到底', () => {
    expect(id('M', 120)).toBe('H2')
    expect(id('M', 1440)).toBe('D')
    expect(id('S', 3600)).toBe('H1')
    expect(id('S', 86_400)).toBe('D')
    expect(id('H', 48)).toBe('D2')
    expect(id('D', 14)).toBe('W2')
    expect(id('H', 168)).toBe('W')
  })

  it('不是整倍数的留在原单位；并上去之后再查上限', () => {
    expect(id('M', 90)).toBe('M90')
    expect(id('M', 61)).toBe('M61')
    expect(id('MN', 24)).toBe('MN24')
    expect(id('H', 25)).toBeNull()
    expect(id('S', 61)).toBe('S61')
    expect(id('S', 301)).toBeNull()
    expect(id('D', 371)).toBeNull() // 53 周
    expect(id('M', 1441)).toBeNull()
  })

  it('n 不是正整数的拒绝', () => {
    for (const n of [0, -1, 1.5, NaN, Infinity]) expect(canonicalFrame('M', n)).toBeNull()
  })
})

describe('毫秒数、名字、先后', () => {
  it('定长的周期有毫秒数，月与年没有', () => {
    expect(frameMs('S45')).toBe(45_000)
    expect(frameMs('M7')).toBe(7 * MIN)
    expect(frameMs('H3')).toBe(3 * HOUR)
    expect(frameMs('D3')).toBe(3 * DAY)
    expect(frameMs('W2')).toBe(14 * DAY)
    expect(frameMs('MN')).toBeNull()
    expect(frameMs('Y')).toBeNull()
    expect(frameMs('M60')).toBeNull()
  })

  it('预设的名字不变', () => {
    const labels = {
      S1: '1 秒',
      M1: '1 分钟',
      M2: '2 分钟',
      M3: '3 分钟',
      M5: '5 分钟',
      M10: '10 分钟',
      M15: '15 分钟',
      M30: '30 分钟',
      M45: '45 分钟',
      H1: '1 小时',
      H2: '2 小时',
      H4: '4 小时',
      H6: '6 小时',
      H8: '8 小时',
      H12: '12 小时',
      D: '1 日',
      D3: '3 日',
      W: '1 周',
      MN: '1 月',
      MN3: '3 月',
      Y: '1 年',
    }
    for (const [id, label] of Object.entries(labels)) expect(textOf(frameLabel(id)), id).toBe(label)
    expect(textOf(frameLabel('M7'))).toBe('7 分钟')
    expect(textOf(frameLabel('MN6'))).toBe('6 月')
    expect(textOf(frameLabel('MN24'))).toBe('24 月')
  })

  it('从短到长；月按平均月长比，一样长靠前的单位在前', () => {
    const ids = ['Y', 'MN3', 'W', 'S45', 'D3', 'H12', 'M7', 'MN', 'D', 'M45', 'S1', 'H1', 'W2', 'MN6']
    const sorted = ids
      .map((id) => parseFrame(id)!)
      .sort(compareFrames)
      .map(frameId)
    expect(sorted).toEqual(['S1', 'S45', 'M7', 'M45', 'H1', 'H12', 'D', 'D3', 'W', 'W2', 'MN', 'MN3', 'MN6', 'Y'])
  })
})

describe('桶的起止', () => {
  it('M7：从当日 0 点起算，当天最后一根截短，次日重新起算', () => {
    const r = rule('M7')
    // 0 点起第 205 个 7 分钟是 23:55，只剩 5 分钟。
    expect(bucketStart(at('2026-10-15T23:59:59.999'), r)).toBe(at('2026-10-15T23:55:00'))
    expect(bucketEnd(at('2026-10-15T23:55:00'), r)).toBe(at('2026-10-16T00:00:00'))
    expect(bucketStart(at('2026-10-16T00:00:00'), r)).toBe(at('2026-10-16T00:00:00'))
    expect(bucketStart(at('2026-10-16T00:06:59.999'), r)).toBe(at('2026-10-16T00:00:00'))
    expect(bucketStart(at('2026-10-16T00:07:00'), r)).toBe(at('2026-10-16T00:07:00'))
    expect(bucketEnd(at('2026-10-16T00:07:00'), r)).toBe(at('2026-10-16T00:14:00'))
  })

  it('用 TradingView 7 分钟图上读到的柱（UTC+8 的 01:02、01:30、02:05、03:01）核对：换成 UTC 离当天 0 点的分钟数能被 7 整除', () => {
    // 2026-10-15 在 tradingview.com 的 BINANCE:BTCUSDT 7 分钟图上读到的开盘时间（本地 UTC+8），换成 UTC。
    for (const open of ['2026-10-14T17:02:00', '2026-10-14T17:30:00', '2026-10-14T18:05:00', '2026-10-14T19:01:00']) {
      expect(bucketStart(at(open), rule('M7'))).toBe(at(open))
    }
  })

  it('S45：每分钟不对齐，从当日 0 点起算；3 小时、2 小时同理', () => {
    expect(bucketStart(at('2026-10-15T00:01:29.999'), rule('S45'))).toBe(at('2026-10-15T00:00:45'))
    expect(bucketEnd(at('2026-10-15T00:00:45'), rule('S45'))).toBe(at('2026-10-15T00:01:30'))
    // 一天 86400 秒 = 1920 个 45 秒，整除，不截短；59 秒不整除，最后一根从 23:59:36 起只有 24 秒（86400 − 1464×59）
    expect(bucketEnd(at('2026-10-15T23:59:15'), rule('S45'))).toBe(at('2026-10-16T00:00:00'))
    expect(bucketStart(at('2026-10-15T23:59:59'), rule('S59'))).toBe(at('2026-10-15T23:59:36'))
    expect(bucketEnd(at('2026-10-15T23:59:36'), rule('S59'))).toBe(at('2026-10-16T00:00:00'))
    expect(bucketStart(at('2026-10-15T10:00:00'), rule('H3'))).toBe(at('2026-10-15T09:00:00'))
    expect(bucketStart(at('2026-10-15T23:00:00'), rule('H5'))).toBe(at('2026-10-15T20:00:00'))
    expect(bucketEnd(at('2026-10-15T20:00:00'), rule('H5'))).toBe(at('2026-10-16T00:00:00'))
  })

  it('D2：自 epoch 日起每 2 天一根', () => {
    // 1970-01-01 是第 0 天；2026-10-15 距今 20,741 天，奇数 → 所在桶从前一天开始。
    expect(bucketStart(at('2026-10-15T12:00:00'), rule('D2'))).toBe(at('2026-10-14T00:00:00'))
    expect(bucketEnd(at('2026-10-14T00:00:00'), rule('D2'))).toBe(at('2026-10-16T00:00:00'))
    expect(bucketStart(at('2026-10-16T00:00:00'), rule('D2'))).toBe(at('2026-10-16T00:00:00'))
  })

  it('W2：自 1970-01-05（周一）起每 2 周一根，必从周一开始', () => {
    const start = bucketStart(at('2026-10-15T12:00:00'), rule('W2'))
    expect(new Date(start).getUTCDay()).toBe(1)
    expect(bucketEnd(start, rule('W2')) - start).toBe(14 * DAY)
    expect(start <= at('2026-10-15T12:00:00') && at('2026-10-15T12:00:00') < start + 14 * DAY).toBe(true)
    expect(bucketStart(start - 1, rule('W2'))).toBe(start - 14 * DAY)
  })

  it('MN6：自 1970-01 起每 6 个月，等于上下半年；MN5 不对齐日历年但可复现', () => {
    expect(bucketStart(at('2026-10-15T12:00:00'), rule('MN6'))).toBe(at('2026-07-01T00:00:00'))
    expect(bucketEnd(at('2026-07-01T00:00:00'), rule('MN6'))).toBe(at('2027-01-01T00:00:00'))
    expect(bucketStart(at('2026-03-31T23:59:59.999'), rule('MN6'))).toBe(at('2026-01-01T00:00:00'))
    // 1970-01 起每 5 个月：2026-10 是第 681 个月（0 起），681 − 681 % 5 = 680 → 2026-09。
    expect(bucketStart(at('2026-10-15T00:00:00'), rule('MN5'))).toBe(at('2026-09-01T00:00:00'))
    expect(bucketEnd(at('2026-09-01T00:00:00'), rule('MN5'))).toBe(at('2027-02-01T00:00:00'))
  })

  it('Y：每年 1 月 1 日起；1970 年以前也是整年', () => {
    expect(bucketStart(at('2026-10-15T00:00:00'), rule('Y'))).toBe(at('2026-01-01T00:00:00'))
    expect(bucketEnd(at('2026-01-01T00:00:00'), rule('Y'))).toBe(at('2027-01-01T00:00:00'))
    expect(bucketStart(at('1969-06-01T00:00:00'), rule('Y'))).toBe(at('1969-01-01T00:00:00'))
  })
})
