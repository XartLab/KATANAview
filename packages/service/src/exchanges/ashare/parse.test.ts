// SPDX-License-Identifier: AGPL-3.0-only
// 上游响应的解析：假响应是照 #447、#462 调研笔记里的形状自己写的（不是录的真数据），量的单位、时间的换算、格式不对时报错都在这里测。
import { describe, expect, it } from 'vite-plus/test'
import { fakePackage, FAKE_SECURITIES, fakeDay } from '../../dev/fake-ashare.ts'
import { parseKlines } from './eastmoney.ts'
import { UpstreamError } from '../http.ts'
import { dailyBarTime, marketHours, minuteBarTime, periodOf } from './periods.ts'
import { kindOf, parseRef, toInstrument, volumeScale } from './symbols.ts'
import { parsePackage } from './tdx-package.ts'
import { parseDaily, parseMinutes, parseQuotes } from './tencent.ts'

const moutai = { venue: 'XSHG', code: '600519' } as const
const smic = { venue: 'XSHG', code: '688981' } as const
const utc = (text: string) => Date.parse(`${text}Z`)

describe('品种', () => {
  it('ref 是「代码@交易所」，沪深同号靠交易所分开；别的写法不认', () => {
    expect(parseRef('000001.XSHG')).toEqual({ venue: 'XSHG', code: '000001' })
    expect(parseRef('000001.XSHE')).toEqual({ venue: 'XSHE', code: '000001' })
    expect(parseRef('BTCUSDT.BINANCE')).toBeNull()
    expect(parseRef('60051.XSHG')).toBeNull()
  })

  it('按代码段分类：股票（板块）、ETF、指数进目录，回购、B 股不进', () => {
    expect(kindOf({ venue: 'XSHG', code: '000001' })).toEqual({ category: 'indices', kind: 'index' })
    expect(kindOf({ venue: 'XSHE', code: '000001' })).toEqual({ category: 'stocks', kind: 'stock' })
    expect(kindOf({ venue: 'XSHG', code: '510300' })).toEqual({ category: 'stocks', kind: 'fund' })
    expect(kindOf({ venue: 'XSHE', code: '159915' })).toEqual({ category: 'stocks', kind: 'fund' })
    expect(kindOf({ venue: 'BJSE', code: '899050' })).toEqual({ category: 'indices', kind: 'index' })
    expect(kindOf({ venue: 'XSHG', code: '204001' })).toBeNull()
    expect(kindOf({ venue: 'XSHG', code: '900901' })).toBeNull()
  })

  it('目录的一项带板块、风险警示标记；ETF 的价位是 0.001', () => {
    expect(toInstrument({ venue: 'XSHE', code: '000004' }, '*ST国华')).toMatchObject({
      ref: '000004.XSHE',
      name: '*ST国华',
      category: 'stocks',
      board: 'main',
      flags: ['delist_risk'],
      quote: 'CNY',
      tickSize: 0.01,
    })
    expect(toInstrument({ venue: 'XSHG', code: '510300' }, '沪深300ETF')).toMatchObject({
      kind: 'fund',
      tickSize: 0.001,
    })
    expect(toInstrument({ venue: 'XSHG', code: '000001' }, '上证指数')).not.toHaveProperty('board')
  })

  it('量：K 线给的是手，科创板给的是股', () => {
    expect(volumeScale(moutai)).toBe(100)
    expect(volumeScale(smic)).toBe(1)
    expect(volumeScale({ venue: 'BJSE', code: '920992' })).toBe(100)
  })
})

describe('周期与时间', () => {
  it('日线是交易日的 UTC 0 点，周线归到周一，月线归到 1 号', () => {
    expect(dailyBarTime('day', '2026-10-22')).toBe(utc('2026-10-22T00:00:00'))
    expect(dailyBarTime('week', '2026-10-23')).toBe(utc('2026-10-19T00:00:00'))
    expect(dailyBarTime('month', '2026-09-30')).toBe(utc('2026-09-01T00:00:00'))
  })

  it('分钟线的标签是北京时间的结束时刻，换成开盘时间（UTC）', () => {
    expect(minuteBarTime(5, '2026-10-22 09:35')).toBe(utc('2026-10-22T01:30:00'))
    expect(minuteBarTime(60, '2026-10-22 14:00')).toBe(utc('2026-10-22T05:00:00'))
  })

  it('只认原生的周期：A 股的 60 分钟不按整点切，不从 1 分钟合', () => {
    expect(periodOf('H1')).toEqual({ kind: 'minute', minutes: 60 })
    expect(periodOf('H4')).toBeNull()
    expect(periodOf('D3')).toBeNull()
  })

  it('交易时段按北京时间与休市日历判断（国庆休市不算）', () => {
    expect(marketHours(utc('2026-10-22T02:00:00'))).toBe(true)
    expect(marketHours(utc('2026-10-22T08:00:00'))).toBe(false)
    expect(marketHours(utc('2026-10-05T02:00:00'))).toBe(false)
  })
})

describe('腾讯', () => {
  it('日线行是「日期, 开, 收, 高, 低, 量」，量换成股', () => {
    const payload = {
      code: 0,
      msg: '',
      data: {
        sh600519: {
          day: [
            ['2026-10-21', '1450.00', '1460.00', '1465.50', '1440.00', '25000.000'],
            ['2026-10-22', '1460.00', '1455.00', '1470.00', '1450.00', '20000.000'],
          ],
        },
      },
    }
    expect(parseDaily(payload, moutai, 'day')).toEqual([
      { time: utc('2026-10-21T00:00:00'), open: 1450, close: 1460, high: 1465.5, low: 1440, volume: 2_500_000 },
      { time: utc('2026-10-22T00:00:00'), open: 1460, close: 1455, high: 1470, low: 1450, volume: 2_000_000 },
    ])
  })

  it('科创板的量本来就是股，不再乘', () => {
    const payload = { data: { sh688981: { week: [['2026-10-23', '80', '81', '82', '79', '5000']] } } }
    expect(parseDaily(payload, smic, 'week')).toEqual([
      { time: utc('2026-10-19T00:00:00'), open: 80, close: 81, high: 82, low: 79, volume: 5000 },
    ])
  })

  it('空列表是这段没数据（上市前），没有节点、参数错、数不是数都是失败', () => {
    expect(parseDaily({ data: { sh600519: { day: [] } } }, moutai, 'day')).toEqual([])
    expect(() => parseDaily({ data: {} }, moutai, 'day')).toThrow(UpstreamError)
    expect(() => parseDaily({ code: 0, msg: 'param error', data: {} }, moutai, 'day')).toThrow('参数不对')
    expect(() =>
      parseDaily({ data: { sh600519: { day: [['2026-10-22', 'x', '1', '1', '1', '1']] } } }, moutai, 'day'),
    ).toThrow(UpstreamError)
  })

  it('分钟线：标签 YYYYMMDDHHMM 是结束时刻', () => {
    const payload = {
      data: { sh600519: { m5: [['202610220935', '1450', '1451', '1452', '1449', '300.00', {}, '0.02']] } },
    }
    expect(parseMinutes(payload, moutai, 5)).toEqual([
      { time: utc('2026-10-22T01:30:00'), open: 1450, close: 1451, high: 1452, low: 1449, volume: 30_000 },
    ])
  })

  it('没有涨跌幅限制的新股：上游的涨跌停价是 -1，当没有', () => {
    const fields = Array.from({ length: 60 }, () => '')
    Object.assign(fields, {
      1: 'C优邦',
      3: '58.05',
      4: '64.00',
      30: '20261225150003',
      35: '58.05/1/2',
      47: '-1',
      48: '-1',
    })
    const quote = parseQuotes(`v_sz301639="${fields.join('~')}";`).get('sz301639')
    expect(quote).toMatchObject({ limitUp: null, limitDown: null })
  })

  it('停牌：开盘价与成交量都是 0 才标；只有一样是 0 的不标', () => {
    const halted = (open: string, volume: string) => {
      const fields = Array.from({ length: 50 }, () => '')
      Object.assign(fields, { 3: '10.00', 4: '10.00', 5: open, 6: volume, 30: '20261022100000', 35: '10.00/0/0' })
      return parseQuotes(`v_sh600519="${fields.join('~')}";`).get('sh600519')!.halted
    }
    expect(halted('0.00', '0')).toBe(true)
    expect(halted('10.00', '0')).toBeUndefined()
    expect(halted('0.00', '12')).toBeUndefined()
  })

  it('停牌：9:30 前开盘价与成交量本来就可能是 0，不标', () => {
    const halted = (stamp: string) => {
      const fields = Array.from({ length: 50 }, () => '')
      Object.assign(fields, { 3: '10.00', 4: '10.00', 5: '0.00', 6: '0', 30: stamp, 35: '10.00/0/0' })
      return parseQuotes(`v_sh600519="${fields.join('~')}";`).get('sh600519')!.halted
    }
    expect(halted('20261022092000')).toBeUndefined()
    expect(halted('20261022092959')).toBeUndefined()
    expect(halted('20261022093000')).toBe(true)
    expect(halted('20261022150003')).toBe(true)
  })

  it('行情快照：昨收、涨跌停、成交额（万元换成元）；不认识的代码没有条目', () => {
    const fields = Array.from({ length: 50 }, () => '')
    Object.assign(fields, {
      0: '1',
      1: '贵州茅台',
      2: '600519',
      3: '1455.00',
      4: '1460.00',
      5: '1460.00',
      6: '20000',
      9: '1454.90',
      10: '12',
      12: '3',
      22: '',
      30: '20261022150003',
      32: '-0.34',
      33: '1470.00',
      34: '1450.00',
      35: '1455.00/20000/2910004321',
      36: '20000',
      37: '291000.5',
      38: '0.16',
      44: '18278.03',
      45: '18278.03',
      49: '0.92',
      47: '1606.00',
      48: '1314.00',
    })
    const text = `v_sh600519="${fields.join('~')}";\nv_pv_none_match="1";\n`
    expect(parseQuotes(text)).toEqual(
      new Map([
        [
          'sh600519',
          {
            last: 1455,
            prevClose: 1460,
            changePercent: -0.34,
            quoteVolume: 2_910_004_321,
            limitUp: 1606,
            limitDown: 1314,
            high: 1470,
            stamp: '20261022150003',
            auction: { volume: 2_000_000, bid1: 1200, bid1Price: 1454.9, bid2: 300, ask1: 0, ask1Price: 0, ask2: 0 },
            name: '贵州茅台',
            open: 1460,
            low: 1450,
            volume: 2_000_000,
            turnoverRate: 0.16,
            volumeRatio: 0.92,
            marketCap: 1_827_803_000_000,
            floatMarketCap: 1_827_803_000_000,
          },
        ],
      ]),
    )
    // 35 缺了额那一段：退回 37 的万元。
    fields[35] = ''
    expect(parseQuotes(`v_sh600519="${fields.join('~')}";`).get('sh600519')?.quoteVolume).toBe(2_910_005_000)
    expect(() => parseQuotes('v_sh600519="1~贵州茅台~600519";')).toThrow(UpstreamError)
  })
})

describe('东方财富 K 线', () => {
  const period = { kind: 'daily', unit: 'day' } as const

  it('CSV 行「日期,开,收,高,低,量（手）,额」', () => {
    const payload = {
      rc: 0,
      data: { code: '920992', market: 0, klines: ['2026-10-22,20.00,20.50,20.80,19.90,1234,2500000.00'] },
    }
    expect(parseKlines(payload, { venue: 'BJSE', code: '920992' }, period)).toEqual([
      { time: utc('2026-10-22T00:00:00'), open: 20, close: 20.5, high: 20.8, low: 19.9, volume: 123_400 },
    ])
  })

  it('科创板的量也是手（腾讯的才是股）', () => {
    const payload = { rc: 0, data: { klines: ['2026-12-29,1,1,1,1,271294,0'] } }
    expect(parseKlines(payload, { venue: 'XSHG', code: '688981' }, period)[0]!.volume).toBe(27_129_400)
  })

  it('分钟线的日期带时刻（结束时刻）', () => {
    const payload = { rc: 0, data: { klines: ['2026-10-22 13:05,20,20,20,20,10,0'] } }
    expect(parseKlines(payload, { venue: 'BJSE', code: '920992' }, { kind: 'minute', minutes: 5 })).toEqual([
      { time: utc('2026-10-22T05:00:00'), open: 20, close: 20, high: 20, low: 20, volume: 1000 },
    ])
  })

  it('data 为 null 是没数据；rc 不是 0、行认不出是失败', () => {
    expect(parseKlines({ rc: 0, data: null }, moutai, period)).toEqual([])
    expect(() => parseKlines({ rc: 102, data: null }, moutai, period)).toThrow('错误码 102')
    expect(() => parseKlines({ rc: 0, data: { klines: ['2026/10/22,1,1,1,1,1,1'] } }, moutai, period)).toThrow(
      UpstreamError,
    )
  })
})

describe('通达信盘后包', () => {
  it('解出沪深京全部有价的证券：名称是 GBK，量是股；整块是 0 的通达信板块跳过', () => {
    const rows = parsePackage(fakePackage('20261022'), '20261022')
    const priced = FAKE_SECURITIES.filter((item) => !item.dark)
    expect(rows).toHaveLength(priced.length)
    const moutaiRow = rows.find((row) => row.venue === 'XSHG' && row.code === '600519')!
    const day = fakeDay(FAKE_SECURITIES[0], '2026-10-22')
    expect(moutaiRow).toEqual({
      venue: 'XSHG',
      code: '600519',
      name: '贵州茅台',
      prevClose: day.prevClose,
      open: day.open,
      high: day.high,
      low: day.low,
      close: day.close,
      volume: day.volume * 100,
      amount: day.amount,
    })
    expect(rows.find((row) => row.code === '880001')).toBeUndefined()
    expect(rows.find((row) => row.venue === 'XSHE' && row.code === '000004')?.name).toBe('*ST国华')
  })

  it('2022-05-06 之前的包没有北交所文件是正常的，之后缺了就是残缺', () => {
    expect(parsePackage(fakePackage('20220104', ['bj']), '20220104').some((row) => row.venue === 'BJSE')).toBe(false)
    expect(() => parsePackage(fakePackage('20261022', ['bj']), '20261022')).toThrow('缺少 bj261022')
  })
})
