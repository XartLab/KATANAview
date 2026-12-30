// SPDX-License-Identifier: AGPL-3.0-only
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { textOf } from '../../i18n/text'
import type { BookRow } from '../ledger-tables/position-book'
import {
  exitPriceText,
  pnlPercentText,
  positionColumnSpecs,
  positionSpecsFor,
  sellableNote,
  sizeText,
  sizeTone,
} from './positions-columns'

// 仓位簿的列名与文字切到英文（#1533）。

const group = (holdings: number) => ({ qty: null, holdings }) as unknown as BookRow
const leaf = (qty: string, avail: string | null = null) =>
  ({ qty, avail, holdings: 1, qtyPlaces: 0 }) as unknown as BookRow

describe('仓位簿的列（中文）', () => {
  it('窄面板同时核对已成、在途、均价和有效保护价，不强留空保护列', () => {
    const row = { holdings: 1, inflight: '0.06', stopLoss: '58000', takeProfit: null }
    for (const today of [true, false]) {
      const kept = positionSpecsFor([row], today)
        .filter((c) => c.keepVisible)
        .map((c) => c.id)
      expect(kept).toEqual(expect.arrayContaining(['size', 'inflight', 'avgPrice', 'stopLoss', 'close']))
      expect(kept).not.toContain('takeProfit')
    }
    expect(positionSpecsFor([], false).find((c) => c.id === 'inflight')?.keepVisible).toBeFalsy()
  })

  it('列名是中文，分组行写「N 仓位」', () => {
    expect(positionColumnSpecs.map((column) => textOf(column.label)).slice(0, 3)).toEqual([
      '代码 · 名称',
      '仓位 / 可卖',
      '在途',
    ])
    expect(sizeText(group(3))).toBe('3 仓位')
  })

  it('仓位写方向加数量：多头「多 3」买色，空头「空 3」卖色，可卖不同时附在后面', () => {
    expect(sizeText(leaf('3'))).toBe('多 3')
    expect(sizeText(leaf('-3'))).toBe('空 3')
    expect(sizeText(leaf('3', '3'))).toBe('多 3')
    expect(sizeText(leaf('3', '2'))).toBe('多 3 / 2')
    expect(sizeText(leaf('0'))).toBe('0')
    expect(sizeTone(leaf('3'))).toBe('buy')
    expect(sizeTone(leaf('-3'))).toBe('sell')
    expect(sizeTone(leaf('0'))).toBeUndefined()
    expect(sizeTone(group(2))).toBeUndefined()
  })

  it('可卖少于持仓时写清原因：今日买入 T+1 锁定、挂单占用分开写数', () => {
    const row = (avail: string, t1Locked: string, reserved: string) =>
      ({ qty: '800', avail, t1Locked, reserved, holdings: 1, qtyPlaces: 0 }) as unknown as BookRow
    expect(sizeText(row('500', '300', '200'))).toBe('多 800 / 300')
    expect(sellableNote(row('500', '300', '200'))).toBe('仓位 800，可卖 300：今日买入 T+1 锁定 300；挂单占用 200')
    expect(sizeText(row('0', '800', '0'))).toBe('多 800 / 0')
    expect(sellableNote(row('0', '800', '0'))).toBe('仓位 800，可卖 0：今日买入 T+1 锁定 800')
    expect(sellableNote(row('800', '0', '800'))).toBe('仓位 800，可卖 0：挂单占用 800')
    expect(sellableNote(row('800', '0', '0'))).toBeUndefined()
  })

  it('浮盈 % 格：带号两位小数，空头价涨为负；算不出写「—」，只有在途的行留空；默认收起', () => {
    const row = (extra: object) =>
      ({
        kind: 'leaf',
        holdings: 1,
        qty: '2',
        avgPrice: '100',
        last: '102',
        mark: '102.5',
        mixedLast: false,
        legs: [],
        ...extra,
      }) as unknown as BookRow
    expect(pnlPercentText(row({}))).toBe('+2.50%')
    expect(pnlPercentText(row({ qty: '-2' }))).toBe('−2.50%')
    expect(pnlPercentText(row({ mark: null }))).toBe('—')
    expect(pnlPercentText(row({ holdings: 0 }))).toBe('')
    expect(positionColumnSpecs.find((column) => column.id === 'openPnlPct')?.visible).toBe(false)
  })

  it('止盈 / 止损格：价格位数照品种；没设与分组行写「—」；只有在途的行留空', () => {
    const row = (extra: object) =>
      ({ kind: 'leaf', holdings: 1, pricePlaces: 1, takeProfit: null, stopLoss: null, ...extra }) as unknown as BookRow
    expect(exitPriceText(row({ takeProfit: '105' }), 'takeProfit')).toBe('105.0')
    expect(exitPriceText(row({ stopLoss: '1234.55' }), 'stopLoss')).toBe('1,234.6')
    expect(exitPriceText(row({}), 'stopLoss')).toBe('—')
    expect(exitPriceText(row({ kind: 'group', holdings: 2 }), 'takeProfit')).toBe('—')
    expect(exitPriceText(row({ holdings: 0 }), 'takeProfit')).toBe('')
  })
})

describe('仓位簿的列切到英文', () => {
  beforeAll(() => activateLocale('en'))
  afterAll(() => activateLocale('zh-CN'))

  it('列名是英文：代码 = Symbol，仓位 = Position', () => {
    expect(positionColumnSpecs.map((column) => textOf(column.label))).toEqual([
      'Symbol · Name',
      'Position / Available',
      'In flight',
      'Avg price',
      'Last',
      'Liquidation price',
      'Distance to liquidation',
      'Unrealized P&L',
      'Unrealized P&L %',
      'Margin / leverage',
      'Margin ratio',
      'Take profit',
      'Stop loss',
      'Market value',
      'Weight',
      'Closed P&L',
      'Fee',
      'Actions',
    ])
  })

  it('分组行的仓位数用复数', () => {
    expect(sizeText(group(1))).toBe('1 position')
    expect(sizeText(group(3))).toBe('3 positions')
  })

  it('方向写 Long / Short', () => {
    expect(sizeText(leaf('3'))).toBe('Long 3')
    expect(sizeText(leaf('-3'))).toBe('Short 3')
  })
})
