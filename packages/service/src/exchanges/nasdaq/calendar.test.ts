// SPDX-License-Identifier: AGPL-3.0-only
// Nasdaq 经济日历的解析（#634）：用录下来的上游响应（fixtures/，2026-10-26 从真接口取的，只挑了几行，行里的值原样），不走网络。
// 对：时刻（Nasdaq 的钟是 UTC−4）、值与单位、没有确切时刻的行不收、国家码、错误响应；以及重要度的分档。
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'
import { UpstreamError } from '../http.ts'
import { nasdaqDate, nasdaqToUtc, parseNasdaqDay, parseValue } from './calendar.ts'
import { classifyImportance } from './importance.ts'

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`./fixtures/nasdaq-${name}.json`, import.meta.url), 'utf8'))
const utc = (text: string) => Date.parse(`${text}Z`)
const find = (events: ReturnType<typeof parseNasdaqDay>, name: string, country?: string) =>
  events.find((event) => event.event === name && (country === undefined || event.countryName === country))!

describe('值与单位', () => {
  it('数、千分位、负数、小数和单位拆开', () => {
    expect(parseValue('4.3%')).toEqual({ value: 4.3, unit: '%' })
    expect(parseValue('1,728K')).toEqual({ value: 1728, unit: 'K' })
    expect(parseValue('-4.930M')).toEqual({ value: -4.93, unit: 'M' })
    expect(parseValue('2.969T')).toEqual({ value: 2.969, unit: 'T' })
    expect(parseValue('1,808.90B')).toEqual({ value: 1808.9, unit: 'B' })
    expect(parseValue('-17.9')).toEqual({ value: -17.9, unit: null })
    expect(parseValue('105')).toEqual({ value: 105, unit: null })
  })

  it('空着的（空格、&nbsp;、短横）和认不得的写法是 null，不猜', () => {
    for (const text of [' ', '', '&nbsp;', '-', 'N/A', '$3.2B', '1.2.3', 'abc', '5 %'])
      expect(parseValue(text)).toBeNull()
  })
})

describe('Nasdaq 的钟', () => {
  it('UTC−4 全年不变：08:30 是 12:30 UTC，冬令时也一样', () => {
    expect(nasdaqToUtc('2026-10-23', 8, 30)).toBe(utc('2026-10-23T12:30:00'))
    expect(nasdaqToUtc('2026-01-09', 9, 30)).toBe(utc('2026-01-09T13:30:00'))
    expect(nasdaqToUtc('2026-10-23', 23, 59)).toBe(utc('2026-10-24T03:59:00'))
  })

  it('一刻属于哪一天：按 UTC−4 分天', () => {
    expect(nasdaqDate(utc('2026-10-23T03:59:59'))).toBe('2026-10-22')
    expect(nasdaqDate(utc('2026-10-23T04:00:00'))).toBe('2026-10-23')
  })
})

describe('一天的响应（2026-10-23 的录像）', () => {
  const events = parseNasdaqDay('2026-10-23', fixture('2026-10-23'))

  it('没有确切时刻的行（24H）不收，其余按时间排', () => {
    expect(events.length).toBe(15)
    expect(events.map((event) => event.time)).toEqual(events.map((event) => event.time).sort((a, b) => a - b))
    expect(events.some((event) => event.event === 'Car Registration')).toBe(false)
  })

  it('美国初请失业金：08:30 的钟 = 12:30 UTC，值是 194 K、预期 200 K、前值 200 K', () => {
    expect(find(events, 'Initial Jobless Claims')).toEqual({
      time: utc('2026-10-23T12:30:00'),
      country: 'US',
      countryName: 'United States',
      event: 'Initial Jobless Claims',
      importance: 'medium',
      previous: 200,
      forecast: 200,
      actual: 194,
      unit: 'K',
    })
    expect(find(events, 'Continuing Jobless Claims')).toMatchObject({ actual: 1728, forecast: 1720, unit: 'K' })
  })

  it('百分比、指数、万亿：单位跟着值走，指数没有单位', () => {
    expect(find(events, 'IPPI')).toMatchObject({ country: 'CA', actual: 2, forecast: 0.9, previous: 1.2, unit: '%' })
    expect(find(events, 'Consumer Confidence')).toMatchObject({ country: 'EU', actual: -17.9, unit: null })
    expect(find(events, 'S&P Global Manufacturing PMI')).toMatchObject({ actual: 53.3, forecast: 54.5, unit: null })
    expect(find(events, 'Reserve Balances with Federal Reserve Banks')).toMatchObject({
      actual: 2.969,
      previous: 3.03,
      unit: 'T',
    })
  })

  it('没有公布的格子（&nbsp;、空格）是 null，不是 0', () => {
    expect(find(events, 'SNB Monetary Policy Assessment')).toMatchObject({
      time: utc('2026-10-23T07:30:00'),
      actual: null,
      forecast: null,
      previous: null,
      unit: null,
      importance: 'high',
    })
    expect(find(events, 'Unemployment Rate')).toMatchObject({ actual: 3.9, forecast: null, previous: 3.8 })
  })

  it('同名两行（香港 CPI 的两个口径）都留着', () => {
    expect(events.filter((event) => event.event === 'CPI').map((event) => event.actual)).toEqual([0.3, 1.9])
  })
})

describe('其他录像', () => {
  it('还没公布的一天：实际值都是 null，全天的假日不收', () => {
    const events = parseNasdaqDay('2026-10-27', fixture('2026-10-27'))
    expect(events.map((event) => event.event)).not.toContain('New Zealand - Labor Day')
    expect(events.every((event) => event.actual === null)).toBe(true)
    expect(find(events, 'German Ifo Business Climate Index')).toMatchObject({
      time: utc('2026-10-27T09:00:00'),
      forecast: 90,
      previous: 89.9,
    })
  })

  it('冬令时的一天：ISM 制造业官方 10:00 美东 = 15:00 UTC，Nasdaq 写 11:00，换出来是 15:00 UTC', () => {
    const events = parseNasdaqDay('2026-11-03', fixture('2026-11-03'))
    expect(find(events, 'ISM Manufacturing PMI').time).toBe(utc('2026-11-03T15:00:00'))
    expect(find(events, 'ISM Manufacturing PMI')).toMatchObject({ importance: 'high', previous: 54.5, actual: null })
  })

  it('只有全天假日的一天是空表', () => {
    expect(parseNasdaqDay('2026-10-25', fixture('2026-10-25'))).toEqual([])
  })

  it('一行里单位对不上的值是 null，不换算', () => {
    const payload = {
      status: { rCode: 200 },
      data: {
        rows: [
          {
            gmt: '08:30',
            country: 'Japan',
            eventName: 'Trade Balance',
            actual: '1.2B',
            consensus: '1.1%',
            previous: '0.9B',
          },
        ],
      },
    }
    expect(parseNasdaqDay('2026-10-23', payload)[0]).toMatchObject({
      actual: 1.2,
      forecast: null,
      previous: 0.9,
      unit: 'B',
    })
  })

  it('认不得的国家码是 null，名字原样留着', () => {
    const payload = {
      status: { rCode: 200 },
      data: {
        rows: [{ gmt: '08:30', country: 'Atlantis', eventName: 'GDP', actual: ' ', consensus: ' ', previous: ' ' }],
      },
    }
    expect(parseNasdaqDay('2026-10-23', payload)[0]).toMatchObject({ country: null, countryName: 'Atlantis' })
  })
})

describe('错误的响应', () => {
  it('rCode 不是 200 报错误码', () => {
    expect(() => parseNasdaqDay('2026-10-23', { status: { rCode: 400 }, data: null })).toThrow(UpstreamError)
  })

  it('形状不对报格式变了：没有 status、没有 data、rows 不是列表、行不是对象、缺列', () => {
    for (const payload of [
      null,
      {},
      { status: { rCode: 200 } },
      { status: { rCode: 200 }, data: { rows: 'x' } },
      { status: { rCode: 200 }, data: { rows: [1] } },
      { status: { rCode: 200 }, data: { rows: [{ gmt: '08:30', country: 'Japan' }] } },
    ])
      expect(() => parseNasdaqDay('2026-10-23', payload), JSON.stringify(payload)).toThrow(
        expect.objectContaining({ failure: expect.stringMatching(/format_changed|error/) }),
      )
  })

  it('rows 是 null（这一天没有事件）是空表', () => {
    expect(parseNasdaqDay('2026-10-23', { status: { rCode: 200 }, data: { rows: null } })).toEqual([])
  })
})

describe('重要度分档（KATANA 自己的分类）', () => {
  it('高：利率决议、央行声明、CPI、GDP、失业率、非农、ISM 制造业 PMI', () => {
    for (const name of [
      'Fed Interest Rate Decision',
      'BoC Rate Statement',
      'FOMC Statement',
      'Non-Farm Payrolls',
      'CPI',
      'Core CPI',
      'Core PCE Price Index',
      'GDP',
      'Unemployment Rate',
      'Retail Sales',
      'ISM Manufacturing PMI',
      'ECB President Lagarde Speaks',
      'SNB Monetary Policy Assessment',
    ])
      expect(classifyImportance(name), name).toBe('high')
  })

  it('中：其余 PMI、PPI、失业金、信心指数、贸易、官员讲话', () => {
    for (const name of [
      'S&P Global Manufacturing PMI',
      'PPI',
      'Initial Jobless Claims',
      'German Ifo Business Climate Index',
      'Trade Balance',
      'Fed Waller Speaks',
      'Crude Oil Inventories',
    ])
      expect(classifyImportance(name), name).toBe('medium')
  })

  it('低：国债拍卖和没有规则的，不冒充高档', () => {
    for (const name of ['4-Week Bill Auction', 'French 3-Month BTF Auction', 'Milk Auctions', 'Unheard Of Index'])
      expect(classifyImportance(name), name).toBe('low')
  })
})
