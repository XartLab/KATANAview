// SPDX-License-Identifier: AGPL-3.0-only
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { originName, tradeAskText, type SpecUnits } from './trades-ask'
import type { TradeTableRow } from './ledger-view'

// 交易表「问 Agent」的摘要文字（#786）：品种、方向、数量、价格、时间、来源；数用台账原值，没登记的单位写「单位无」。

const row = (patch: Partial<TradeTableRow> = {}): TradeTableRow => ({
  id: 't1',
  execId: 'x1',
  orderId: null,
  accountId: 'acc-main',
  account: '主账户',
  accountSource: 'manual',
  stale: false,
  instrument: 'BTCUSDT-PERP.BINANCE',
  side: 'buy',
  qty: '0.500',
  price: '67322.10',
  time: Date.parse('2026-10-24T01:47:12.123Z'),
  fees: [],
  note: '',
  origin: 'import',
  owner: { kind: 'unknown', name: null },
  places: { price: 1, qty: 3 },
  ...patch,
})
const SPECS = new Map<string, SpecUnits>([['BTCUSDT-PERP.BINANCE', { base: 'BTC', quote: 'USDT', contractSize: '1' }]])

beforeAll(() => activateLocale('zh-CN'))
afterAll(() => activateLocale('zh-CN'))

describe('交易摘要', () => {
  it('一笔：品种、方向、数量与价格带单位、时间带时区、来源与账户', () => {
    expect(tradeAskText([row()], SPECS, 'Asia/Shanghai')).toBe(
      [
        '[交易] 买入 BTCUSDT.P · 数量 0.500 BTC · 价格 67322.10 USDT',
        '时间 2026-10-24 09:47:12.123（UTC+8） · 来源 导入 · 账户 主账户',
        'BTCUSDT-PERP.BINANCE · manual · kref:fill/acc-main/t1',
      ].join('\n'),
    )
  })

  it('同名账户里的同号成交按账户与成交 id 区分，引用中的分隔符不拆段', () => {
    const selected = tradeAskText([row(), row({ accountId: 'paper/a', id: 'x#1', stale: true })], SPECS, 'utc')!
    expect(selected).toContain('kref:fill/acc-main/t1')
    expect(selected).toContain('kref:fill/paper%2Fa/x%231')
    expect(selected).toContain('数据可能已过期')
  })

  it('品种没登记：单位写「单位无」，不猜；合约张数写面值', () => {
    expect(tradeAskText([row()], new Map(), 'utc')).toContain('数量 0.500（单位无） · 价格 67322.10（单位无）')
    const specs = new Map<string, SpecUnits>([
      ['BTCUSDT-PERP.BINANCE', { base: 'BTC', quote: 'USDT', contractSize: '0.01' }],
    ])
    expect(tradeAskText([row()], specs, 'utc')).toContain('数量 0.500 张（每张 0.01 BTC）')
  })

  it('来源的几种写法', () => {
    expect(originName('ui')).toBe('手动录入')
    expect(originName('agent')).toBe('Agent 补录')
    expect(originName('import')).toBe('导入')
    expect(originName('other-source')).toBe('other-source')
    expect(tradeAskText([row({ origin: '' })], SPECS, 'utc')).toContain('来源 无')
  })

  it('没选中只打开面板；同一委托多笔成交按表中顺序全部带入，包括最后一笔零头', () => {
    expect(tradeAskText([], SPECS, 'utc')).toBeNull()
    const two = tradeAskText([row(), row({ id: 't2', side: 'sell' })], SPECS, 'utc')!
    expect(two.split('\n\n')).toHaveLength(2)
    expect(two.split('\n\n')[1]).toContain('卖出')
    const many = Array.from({ length: 23 }, (_, index) =>
      row({ id: `t${index}`, orderId: 'one', qty: index === 22 ? '0.003' : '0.500' }),
    )
    const text = tradeAskText(many, SPECS, 'utc')!
    expect(text.match(/\[交易\]/g)).toHaveLength(23)
    expect(text.split('\n\n').at(-1)).toContain('数量 0.003 BTC')
    expect(text).toContain('kref:fill/acc-main/t22')
  })
})
