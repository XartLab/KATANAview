// SPDX-License-Identifier: AGPL-3.0-only
import type { Instrument } from '@katanaview/market/instruments'
import { describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { marketStatusName, quoteDelayText } from '../kit/market/market-status'
import { sessionLines, stepText, symbolInfoRows } from './symbol-info'

// 品种信息窗的字段（#700）：从品种目录与交易规则读，缺的写「未知」，不猜。时刻一律注入。

const AT = Date.parse('2026-10-21T10:00:00+08:00')

const MAOTAI: Instrument = {
  ref: '600519.XSHG',
  code: '600519',
  symbol: '600519',
  venue: 'XSHG',
  category: 'stocks',
  product: 'spot',
  base: '600519',
  quote: 'CNY',
  precision: 2,
  tickSize: 0.01,
  name: '贵州茅台',
  board: 'main',
}
const PERP: Instrument = {
  ref: 'BTCUSDT-PERP.BINANCE',
  code: 'BTCUSDT.P',
  symbol: 'BTCUSDT',
  venue: 'BINANCE',
  category: 'crypto',
  product: 'perp',
  base: 'BTC',
  quote: 'USDT',
  precision: 1,
  tickSize: 0.1,
}

const field = (rows: ReturnType<typeof symbolInfoRows>, key: string) => {
  const row = rows.find((item) => item.key === key)
  if (!row) throw new Error(`没有 ${key}`)
  return row
}

describe('symbolInfoRows', () => {
  it('A 股：各字段照目录与沪深规则，九行按约定的顺序', () => {
    const rows = symbolInfoRows(MAOTAI, 'A 股公开行情', AT)
    expect(rows.map((row) => row.key)).toEqual([
      'code',
      'name',
      'venue',
      'type',
      'tick',
      'multiplier',
      'sessions',
      'zone',
      'source',
    ])
    expect(rows.map((row) => [row.label, row.lines.join(' / ')])).toEqual([
      ['代码', '600519'],
      ['名称', '贵州茅台'],
      ['交易所', '上交所'],
      ['类型', '股票 · 现货'],
      ['最小变动价位', '0.01'],
      ['合约乘数', '未知'],
      [
        '交易时段',
        '09:15–09:30 开盘集合竞价 / 09:30–11:30 连续竞价 / 11:30–13:00 午休 / 13:00–14:57 连续竞价 / 14:57–15:00 收盘集合竞价 / 15:05–15:30 盘后固定价格交易',
      ],
      ['时区', 'Asia/Shanghai（UTC+8）'],
      ['数据源', 'A 股公开行情'],
    ])
  })

  it('数据源没给的写「未知」并标出来：名称、合约乘数、数据源', () => {
    const rows = symbolInfoRows(PERP, null, AT)
    for (const key of ['name', 'multiplier', 'source']) {
      expect(field(rows, key).lines).toEqual(['未知'])
      expect(field(rows, key).unknown).toBe(true)
    }
    expect(field(rows, 'code').unknown).toBe(false)
  })

  it('加密货币：7×24、UTC、目录给的最小价位；数据源给了合约乘数就写', () => {
    const rows = symbolInfoRows({ ...PERP, contractMultiplier: 0.001 }, '币安', AT)
    expect(field(rows, 'sessions').lines).toEqual(['7×24 连续交易'])
    expect(field(rows, 'zone').lines).toEqual(['UTC'])
    expect(field(rows, 'tick').lines).toEqual(['0.1'])
    expect(field(rows, 'multiplier').lines).toEqual(['0.001'])
    expect(field(rows, 'type').lines).toEqual(['加密货币 · 永续'])
  })

  it('交易所不认识、没有规则：交易所、时段、时区都是「未知」，不猜', () => {
    const rows = symbolInfoRows({ ...MAOTAI, venue: 'nowhere', category: 'stocks' }, '某源', AT)
    for (const key of ['venue', 'sessions', 'zone']) expect(field(rows, key).lines).toEqual(['未知'])
  })

  it('基金按规则分层用 0.001 的最小变动价位（深 3.3.11）', () => {
    const fund = { ...MAOTAI, code: '510300', symbol: '510300', kind: 'fund' as const, board: undefined }
    expect(field(symbolInfoRows(fund, null, AT), 'tick').lines).toEqual(['0.001'])
  })
})

describe('stepText 与 sessionLines', () => {
  it('步长不写科学计数法、不带浮点尾巴', () => {
    expect(stepText(1e-7)).toBe('0.0000001')
    expect(stepText(0.1 + 0.2)).toBe('0.3')
    expect(stepText(25)).toBe('25')
  })

  it('相邻的同一阶段并成一段', () => {
    expect(
      sessionLines([
        { phase: 'open_auction', from: '09:15', to: '09:20', cancellable: true },
        { phase: 'open_auction', from: '09:20', to: '09:30', cancellable: false },
      ]),
    ).toEqual(['09:15–09:30 开盘集合竞价'])
  })
})

describe('图例上的状态与延迟的字', () => {
  it('五个状态的名字', () => {
    expect((['open', 'auction', 'break', 'post', 'closed'] as const).map(marketStatusName)).toEqual([
      '开盘',
      '集合竞价',
      '午休',
      '盘后',
      '休市',
    ])
  })

  it('数据源声明了延迟：整分钟写分钟，否则写秒；没声明或 0 不写', () => {
    expect(quoteDelayText(900)).toBe('延迟 15 分钟')
    expect(quoteDelayText(30)).toBe('延迟 30 秒')
    expect(quoteDelayText(undefined)).toBeNull()
    expect(quoteDelayText(0)).toBeNull()
    expect(quoteDelayText(Number.NaN)).toBeNull()
  })
})

describe('英文界面', () => {
  it('切到英文后状态名与「未知」跟着变', async () => {
    await activateLocale('en')
    try {
      expect(marketStatusName('break')).toBe('Lunch break')
      expect(field(symbolInfoRows(PERP, null, AT), 'multiplier').lines).toEqual(['Unknown'])
    } finally {
      await activateLocale('zh-CN')
    }
  })
})
