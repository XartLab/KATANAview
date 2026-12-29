// SPDX-License-Identifier: AGPL-3.0-only
import { textOf } from './wire/message'
import { describe, expect, it } from 'vite-plus/test'
import type { Instrument } from './instruments'
import {
  badgesOf,
  boardOf,
  flagsOf,
  isTradingDay,
  limitPrices,
  previousTradingDay,
  priceLimitSchedule,
  rulesFor,
  sessionOf,
  tradingDayClockOf,
  tradingDayOpen,
  settlementBasis,
  tradingDayOn,
} from './rules'
import type { InstrumentFlag } from './rules'
import vectors from './cn-limits.vectors.json'

// 金样例的出处见 rules-cn.ts 各表旁的条号（深交所《交易规则（2026年修订）》为主，#454 调研笔记 2026-10-21 读）。

const stock = (patch: Partial<Instrument> & Pick<Instrument, 'symbol' | 'venue'>): Instrument => ({
  ref: `${patch.symbol}.${patch.venue}`,
  code: patch.symbol,
  category: 'stocks',
  product: 'spot',
  base: patch.symbol,
  quote: 'CNY',
  precision: 2,
  tickSize: 0.01,
  ...patch,
})

/** 交易所当地（东八区）的某一刻。 */
const at = (date: string, clock: string) => Date.parse(`${date}T${clock}:00+08:00`)

const MAOTAI = stock({ symbol: '600519', venue: 'XSHG', board: 'main', name: '贵州茅台' })
const CHINEXT = stock({ symbol: '300750', venue: 'XSHE', board: 'chinext' })
const STAR = stock({ symbol: '688981', venue: 'XSHG', board: 'star' })
const BSE = stock({ symbol: '920001', venue: 'BJSE', board: 'bse' })
const MAIN_ST = stock({ symbol: '000001', venue: 'XSHE', board: 'main', flags: ['st'] })

const DAY = at('2026-10-21', '10:00')

describe('涨跌停价（深 3.3.13、3.3.14）', () => {
  it('主板 10%、创业板与科创板 20%、北交所 30%，四舍五入到 0.01', () => {
    expect(limitPrices(rulesFor(MAOTAI, DAY)!, 10.05, 0.01)).toEqual({ up: 11.06, down: 9.05 })
    expect(limitPrices(rulesFor(CHINEXT, DAY)!, 10.05, 0.01)).toEqual({ up: 12.06, down: 8.04 })
    expect(limitPrices(rulesFor(STAR, DAY)!, 10.05, 0.01)).toEqual({ up: 12.06, down: 8.04 })
    expect(limitPrices(rulesFor(BSE, DAY)!, 10.05, 0.01)).toEqual({ up: 13.07, down: 7.04 })
  })

  it('.5 恰好落在中间时向上取（10.15 × 1.1 = 11.165 → 11.17），不被浮点带偏', () => {
    expect(limitPrices({ priceLimitPercent: 10 }, 10.15, 0.01)).toEqual({ up: 11.17, down: 9.14 })
  })

  it('离前收盘价不足一个价位时按一个价位（深 3.3.14）', () => {
    // 0.03 × 1.1 = 0.033 → 0.03，和前收盘价一样，取 0.04；跌停同理取 0.02。
    expect(limitPrices({ priceLimitPercent: 10 }, 0.03, 0.01)).toEqual({ up: 0.04, down: 0.02 })
  })

  it('没有涨跌幅时是 null', () => {
    expect(limitPrices({ priceLimitPercent: null }, 10, 0.01)).toBeNull()
  })
})

describe('按日期取规则', () => {
  it('主板 ST：2026-07-05 是 5%，2026-07-06 起 10%（上证发〔2026〕41号）', () => {
    expect(rulesFor(MAIN_ST, at('2026-07-05', '10:00'))!.priceLimitPercent).toBe(5)
    expect(rulesFor(MAIN_ST, at('2026-07-06', '10:00'))!.priceLimitPercent).toBe(10)
  })

  it('创业板 ST 一直 20%', () => {
    const st = { ...CHINEXT, flags: ['st'] as const }
    expect(rulesFor(st, at('2026-07-05', '10:00'))!.priceLimitPercent).toBe(20)
  })

  it('新股上市前 5 个交易日不设涨跌幅，第 6 个交易日起恢复（深 3.3.15）', () => {
    // 2026-09-14（周一）上市：14–18 是前 5 个交易日，21 是第 6 个。
    const ipo = { ...MAOTAI, listedOn: '2026-09-14' }
    expect(rulesFor(ipo, at('2026-09-18', '10:00'))!.priceLimitPercent).toBeNull()
    expect(rulesFor(ipo, at('2026-09-21', '10:00'))!.priceLimitPercent).toBe(10)
  })

  it('数前 5 个交易日跳过休市日：9-22 上市，中秋 9-25 休市，第 5 个交易日是 9-28', () => {
    // 2026 中秋休市 9-25（周五），周末不开：22、23、24、28、29 是前 5 个。
    const ipo = { ...MAOTAI, listedOn: '2026-09-22' }
    expect(rulesFor(ipo, at('2026-09-29', '10:00'))!.priceLimitPercent).toBeNull()
    expect(rulesFor(ipo, at('2026-09-30', '10:00'))!.priceLimitPercent).toBe(10)
  })

  it('北交所只有上市首日不设涨跌幅', () => {
    const ipo = { ...BSE, listedOn: '2026-10-19' }
    expect(rulesFor(ipo, at('2026-10-19', '10:00'))!.priceLimitPercent).toBeNull()
    expect(rulesFor(ipo, at('2026-10-20', '10:00'))!.priceLimitPercent).toBe(30)
  })

  it('科创板申报数量：200 股起、超出部分 1 股递增；主板 100 股整数倍（深 3.3.8）', () => {
    expect(rulesFor(STAR, DAY)!.lot).toMatchObject({ min: 200, step: 1 })
    expect(rulesFor(MAOTAI, DAY)!.lot).toMatchObject({ min: 100, step: 100 })
  })

  it('债券 ETF 由数据源标 T+0，股票型 ETF 照默认 T+1（深 3.1.4、3.1.5）', () => {
    const equityEtf = stock({ symbol: '510300', venue: 'XSHG', kind: 'fund' })
    const bondEtf = stock({ symbol: '511010', venue: 'XSHG', kind: 'fund', rules: { settlement: 'T+0' } })
    expect(rulesFor(equityEtf, DAY)!.settlement).toBe('T+1')
    expect(rulesFor(bondEtf, DAY)!.settlement).toBe('T+0')
    expect(rulesFor(equityEtf, DAY)!.tickSize).toBe(0.001)
  })

  it('ETF 按交易所名单（#3039）：跨境、货币 ETF T+0，创业板 ETF 2020-08-24 起 20%，不在名单上的 ±10%、T+1', () => {
    const fund = (symbol: string, venue: string) => stock({ symbol, venue, kind: 'fund' })
    const nasdaq = fund('513100', 'XSHG')
    const money = fund('511880', 'XSHG')
    const chinext = fund('159915', 'XSHE')
    const csi300 = fund('510300', 'XSHG')
    expect(rulesFor(nasdaq, DAY)).toMatchObject({ settlement: 'T+0', priceLimitPercent: 10 })
    expect(rulesFor(money, DAY)!.settlement).toBe('T+0')
    expect(rulesFor(chinext, DAY)).toMatchObject({ settlement: 'T+1', priceLimitPercent: 20 })
    expect(rulesFor(chinext, at('2020-08-21', '10:00'))!.priceLimitPercent).toBe(10)
    expect(rulesFor(csi300, DAY)).toMatchObject({ settlement: 'T+1', priceLimitPercent: 10, tickSize: 0.001 })
    // 同一个代码当股票看（不是基金）不套 ETF 名单。
    expect(rulesFor(stock({ symbol: '513100', venue: 'XSHG' }), DAY)!.settlement).toBe('T+1')
    // 只在一段日子里 20% 的（159955 2020-08-24 至 2022-11-29）：沿革里有这两个变化点。
    expect(priceLimitSchedule(fund('159955', 'XSHE'))).toEqual([
      { from: null, percent: 10 },
      { from: '2020-08-24', percent: 20 },
      { from: '2022-11-30', percent: 10 },
    ])
  })

  it('可转债 T+0、涨跌幅 20%', () => {
    const bond = stock({ symbol: '123001', venue: 'XSHE', kind: 'convertible' })
    expect(rulesFor(bond, DAY)).toMatchObject({ settlement: 'T+0', priceLimitPercent: 20 })
  })

  it('加密货币交易所没有这些规则', () => {
    const btc = stock({ symbol: 'BTCUSDT', venue: 'BINANCE', category: 'crypto' })
    expect(rulesFor(btc, DAY)).toBeNull()
    expect(sessionOf(btc, DAY)).toBeNull()
  })
})

describe('交易时段（深 2.3.2、3.3.1、3.6.x）', () => {
  const phase = (instrument: Instrument, date: string, clock: string) => sessionOf(instrument, at(date, clock))

  it('09:22 开盘集合竞价不可撤单，11:45 午休，14:58 收盘集合竞价，15:10 盘后', () => {
    expect(phase(MAOTAI, '2026-10-21', '09:22')).toMatchObject({ phase: 'open_auction', cancellable: false })
    expect(phase(MAOTAI, '2026-10-21', '09:17')).toMatchObject({ phase: 'open_auction', cancellable: true })
    expect(phase(MAOTAI, '2026-10-21', '11:45')?.phase).toBe('break')
    expect(phase(MAOTAI, '2026-10-21', '14:58')).toMatchObject({ phase: 'close_auction', cancellable: false })
    expect(phase(MAOTAI, '2026-10-21', '15:10')?.phase).toBe('after_hours')
    expect(phase(MAOTAI, '2026-10-21', '15:02')?.phase).toBe('closed')
  })

  it('北交所没有盘后固定价格交易', () => {
    expect(phase(BSE, '2026-10-21', '15:10')?.phase).toBe('closed')
  })

  it('周末、休市日整天休市', () => {
    expect(phase(MAOTAI, '2026-10-24', '10:00')?.phase).toBe('closed')
    expect(phase(MAOTAI, '2026-10-07', '10:00')?.phase).toBe('closed')
    expect(isTradingDay('2026-10-08', 'cn')).toBe(true)
    expect(isTradingDay('2026-10-07', 'cn')).toBe(false)
    expect(previousTradingDay('2026-10-08', 'cn')).toBe('2026-09-30')
    expect(previousTradingDay('2026-10-26', 'cn')).toBe('2026-10-23')
  })

  // 国办发明电〔2026〕10号（2026-11-05）的放假安排换算成休市的工作日（#2791）；交易所公告出来后以公告为准。
  it('2027 年：法定节假日的工作日休市，调休上班的周末不开市', () => {
    const closedWeekdays: string[] = []
    for (let t = Date.UTC(2027, 0, 1); t < Date.UTC(2028, 0, 1); t += 86_400_000) {
      const date = new Date(t).toISOString().slice(0, 10)
      const weekday = new Date(t).getUTCDay()
      if (weekday !== 0 && weekday !== 6 && !isTradingDay(date, 'cn')) closedWeekdays.push(date)
    }
    expect(closedWeekdays).toEqual([
      '2027-01-01',
      '2027-02-05',
      '2027-02-08',
      '2027-02-09',
      '2027-02-10',
      '2027-02-11',
      '2027-02-12',
      '2027-04-05',
      '2027-05-03',
      '2027-05-04',
      '2027-05-05',
      '2027-06-09',
      '2027-09-15',
      '2027-10-01',
      '2027-10-04',
      '2027-10-05',
      '2027-10-06',
      '2027-10-07',
    ])
    for (const makeUpWorkday of ['2027-01-31', '2027-02-14', '2027-05-08', '2027-09-26', '2027-10-09']) {
      expect(isTradingDay(makeUpWorkday, 'cn')).toBe(false)
    }
    expect(previousTradingDay('2027-02-15', 'cn')).toBe('2027-02-04')
    expect(previousTradingDay('2027-10-08', 'cn')).toBe('2027-09-30')
    expect(previousTradingDay('2027-01-04', 'cn')).toBe('2026-12-31')
  })
})

const plain = (list: ReturnType<typeof badgesOf>) =>
  list.map((badge) => ({ ...badge, label: textOf(badge.label), name: textOf(badge.name) }))

describe('板块、标记与徽标', () => {
  it('按代码段认板块', () => {
    expect(boardOf('XSHG', '600519')).toBe('main')
    expect(boardOf('XSHG', '688981')).toBe('star')
    expect(boardOf('XSHE', '000001')).toBe('main')
    expect(boardOf('XSHE', '002594')).toBe('main')
    expect(boardOf('XSHE', '300750')).toBe('chinext')
    expect(boardOf('XSHE', '309800')).toBeNull()
    expect(boardOf('BJSE', '920001')).toBe('bse')
    expect(boardOf('XSHG', '510300')).toBeNull()
  })

  it('按简称前缀认风险警示', () => {
    expect(flagsOf('*ST 某某')).toEqual(['delist_risk'])
    expect(flagsOf('ST某某')).toEqual(['st'])
    expect(flagsOf('贵州茅台')).toEqual([])
  })

  it('徽标：创、科、北、ST，主板不标', () => {
    expect(badgesOf(MAOTAI)).toEqual([])
    expect(badgesOf(STAR).map((badge) => textOf(badge.label))).toEqual(['科'])
    expect(badgesOf({ board: 'chinext', flags: ['st'] }).map((badge) => textOf(badge.label))).toEqual(['创', 'ST'])
    expect(plain(badgesOf(BSE))).toEqual([{ id: 'bse', label: '北', name: '北交所', limitPercent: 30 }])
    expect(plain(badgesOf(STAR))).toEqual([{ id: 'star', label: '科', name: '科创板', limitPercent: 20 }])
    expect(plain(badgesOf({ board: 'chinext' }))).toEqual([
      { id: 'chinext', label: '创', name: '创业板', limitPercent: 20 },
    ])
    expect(badgesOf({ board: 'main', flags: ['delist_risk'] }).map((badge) => textOf(badge.label))).toEqual(['*ST'])
  })
})

describe('可卖的交收口径', () => {
  it('股票 T+1；当前交易日按交易所当地日期', () => {
    const basis = settlementBasis(MAOTAI, DAY)!
    expect(basis.settlement).toBe('T+1')
    expect(basis.today).toBe('2026-10-21')
  })

  it('按交易所当地日期认成交日：UTC 前一天 17:00 是东八区当天 01:00', () => {
    expect(settlementBasis(MAOTAI, DAY)!.tradeDateOf(Date.parse('2026-10-20T17:00:00Z'))).toBe('2026-10-21')
  })

  it('周末与节假日按交易日历算到下一个交易日：周六是周一，国庆长假是节后第一天', () => {
    expect(tradingDayOn('2026-10-24', 'cn')).toBe('2026-10-26')
    expect(tradingDayOn('2026-10-01', 'cn')).toBe('2026-10-08')
    expect(tradingDayOn('2026-10-23', 'cn')).toBe('2026-10-23')
    expect(settlementBasis(MAOTAI, at('2026-10-24', '10:00'))!.today).toBe('2026-10-26')
  })

  it('T+0 的债券 ETF 照规则表的品种覆盖，不硬编码', () => {
    const bondEtf = stock({ symbol: '511010', venue: 'XSHG', kind: 'fund', rules: { settlement: 'T+0' } })
    expect(settlementBasis(bondEtf, DAY)!.settlement).toBe('T+0')
  })

  it('交易所没有规则时是 null', () => {
    const btc = stock({ symbol: 'BTCUSDT', venue: 'BINANCE', category: 'crypto' })
    expect(settlementBasis(btc, DAY)).toBeNull()
  })
})

describe('交易日的开盘时刻（逐笔委托从这里重放，#2638）', () => {
  const day = tradingDayClockOf(MAOTAI, DAY)!

  it('沪深从 09:15 开盘集合竞价算起；当天开过盘取当天，盘前取上一个交易日', () => {
    expect(day).toEqual({ timeZone: 'Asia/Shanghai', calendar: 'cn', open: '09:15' })
    expect(tradingDayOpen(day, at('2026-10-21', '10:00'))).toBe(at('2026-10-21', '09:15'))
    expect(tradingDayOpen(day, at('2026-10-21', '09:15'))).toBe(at('2026-10-21', '09:15'))
    expect(tradingDayOpen(day, at('2026-10-21', '09:14'))).toBe(at('2026-10-20', '09:15'))
  })

  it('休市时取最近一个交易日：次日凌晨、周末、长假', () => {
    // 周五夜里、周六凌晨 04:00（固定回看 18 小时会从周五 10:00 起，丢掉早盘）
    expect(tradingDayOpen(day, at('2026-11-21', '04:00'))).toBe(at('2026-11-20', '09:15'))
    expect(tradingDayOpen(day, at('2026-11-23', '08:00'))).toBe(at('2026-11-20', '09:15'))
    // 国庆休市（上证公告〔2025〕45号）：10-06 取节前最后一个交易日 09-30
    expect(tradingDayOpen(day, at('2026-10-06', '11:00'))).toBe(at('2026-09-30', '09:15'))
  })

  it('交易所没有规则（7×24）是 null', () => {
    expect(tradingDayClockOf(stock({ symbol: 'BTCUSDT', venue: 'BINANCE' }), DAY)).toBeNull()
  })
})

describe('涨跌幅沿革与上市初期窗口（金样例，TSP price_limits.py 逐位一致）', () => {
  const vectorInstrument = (row: { code: string; venue: string; board: string; flags?: string[]; listedOn?: string }) =>
    stock({
      symbol: row.code,
      venue: row.venue,
      board: row.board as Instrument['board'],
      flags: (row.flags ?? []) as InstrumentFlag[],
      listedOn: row.listedOn,
    })

  it.each(vectors.priceLimitPercent)('$code $board 在 $date（ST=$flags）涨跌幅 $priceLimitPercent%', (row) => {
    const instrument = vectorInstrument(row)
    expect(rulesFor(instrument, at(row.date, '10:00'))!.priceLimitPercent).toBe(row.priceLimitPercent)
  })

  it.each(vectors.noLimitListingDays)('$code $board 上市于 $listedOn：窗口 $noLimitListingDays 个交易日', (row) => {
    const instrument = vectorInstrument(row)
    const limit = rulesFor(instrument, at(row.listedOn, '10:00'))!.priceLimitPercent
    expect(limit === null).toBe(row.noLimitListingDays > 0)
  })

  it.each(vectors.limitPrices)('前收 $prevClose、涨跌幅 $priceLimitPercent% 的涨跌停价', (row) => {
    expect(limitPrices({ priceLimitPercent: row.priceLimitPercent }, row.prevClose, row.tickSize)).toEqual({
      up: row.up,
      down: row.down,
    })
  })

  it('创业板 2020-08-24 以前：非 ST 10%，ST 与 *ST 5%；之后 20%', () => {
    const gem = (flags: InstrumentFlag[] = []) => ({ ...CHINEXT, flags })
    expect(rulesFor(gem(), at('2020-08-21', '10:00'))!.priceLimitPercent).toBe(10)
    expect(rulesFor(gem(['st']), at('2020-08-21', '10:00'))!.priceLimitPercent).toBe(5)
    expect(rulesFor(gem(['delist_risk']), at('2020-08-21', '10:00'))!.priceLimitPercent).toBe(5)
    expect(rulesFor(gem(), at('2020-08-24', '10:00'))!.priceLimitPercent).toBe(20)
  })

  it('没有 listedOn 的品种不匹配 listedBefore 层：窗口仍是默认的 5 天（rulesFor 只在有上市日时才数窗口）', () => {
    expect(rulesFor(MAOTAI, at('2019-07-22', '10:00'))!.noLimitListingDays).toBe(5)
    expect(rulesFor(MAOTAI, at('2019-07-22', '10:00'))!.priceLimitPercent).toBe(10)
  })
})

describe('涨跌幅按日期生效的沿革（priceLimitSchedule）', () => {
  it('创业板老股：2020-08-24 前 10%，当天起 20%', () => {
    expect(
      priceLimitSchedule(stock({ symbol: '300100', venue: 'XSHE', board: 'chinext', listedOn: '2015-06-01' })),
    ).toEqual([
      { from: null, percent: 10 },
      { from: '2020-08-24', percent: 20 },
    ])
  })

  it('沪深主板 *ST：2026-07-06 前 5%，当天起 10%', () => {
    expect(
      priceLimitSchedule(
        stock({ symbol: '600200', venue: 'XSHG', board: 'main', flags: ['delist_risk'], listedOn: '2010-01-04' }),
      ),
    ).toEqual([
      { from: null, percent: 5 },
      { from: '2026-07-06', percent: 10 },
    ])
  })

  it('主板注册制新股：上市日起 5 个交易日不设，跳过端午休市，第 6 个交易日（2024-06-11）起 10%', () => {
    expect(
      priceLimitSchedule(stock({ symbol: '603100', venue: 'XSHG', board: 'main', listedOn: '2024-06-03' })),
    ).toEqual([
      { from: null, percent: 10 },
      { from: '2024-06-03', percent: null },
      { from: '2024-06-11', percent: 10 },
    ])
  })

  it('北交所新股只有上市首日不设，次日起 30%', () => {
    expect(
      priceLimitSchedule(stock({ symbol: '920100', venue: 'BJSE', board: 'bse', listedOn: '2024-05-06' })),
    ).toEqual([
      { from: null, percent: 30 },
      { from: '2024-05-06', percent: null },
      { from: '2024-05-07', percent: 30 },
    ])
  })

  it('每一段的涨跌幅跟 rulesFor 在那段里任何一天取的一致', () => {
    const one = stock({ symbol: '300200', venue: 'XSHE', board: 'chinext', flags: ['st'], listedOn: '2012-03-01' })
    const spans = priceLimitSchedule(one)!
    for (const date of ['2019-01-02', '2020-08-21', '2020-08-24', '2026-07-06']) {
      const span = spans.filter((item) => item.from === null || item.from <= date).at(-1)!
      expect(span.percent, date).toBe(rulesFor(one, Date.parse(`${date}T04:00:00Z`))!.priceLimitPercent)
    }
  })

  it('交易所没有规则（加密货币）是 null', () => {
    expect(priceLimitSchedule(stock({ symbol: 'BTCUSDT', venue: 'BINANCE' }))).toBeNull()
  })
})
