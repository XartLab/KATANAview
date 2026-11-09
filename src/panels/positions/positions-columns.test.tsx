// SPDX-License-Identifier: AGPL-3.0-only
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { textOf } from '../../i18n/text'
import type { BookRow } from '../ledger-tables/position-book'
import { positionColumnSpecs, sizeText, sizeTone } from './positions-columns'

// 仓位簿的列名与文字切到英文（#1533）。

const group = (holdings: number) => ({ qty: null, holdings }) as unknown as BookRow
const leaf = (qty: string, avail: string | null = null) =>
  ({ qty, avail, holdings: 1, qtyPlaces: 0 }) as unknown as BookRow

describe('仓位簿的列（中文）', () => {
  it('列名是中文，分组行写「N 仓位」', () => {
    expect(positionColumnSpecs.map((column) => textOf(column.label)).slice(0, 3)).toEqual([
      '代码 · 名称',
      '仓位 / 可卖',
      '在途',
    ])
    expect(sizeText(group(3))).toBe('3 仓位')
  })

  it('仓位写方向加数量：多头「多 3」涨色，空头「空 3」跌色，可卖不同时附在后面', () => {
    expect(sizeText(leaf('3'))).toBe('多 3')
    expect(sizeText(leaf('-3'))).toBe('空 3')
    expect(sizeText(leaf('3', '3'))).toBe('多 3')
    expect(sizeText(leaf('3', '2'))).toBe('多 3 / 2')
    expect(sizeText(leaf('0'))).toBe('0')
    expect(sizeTone(leaf('3'))).toBe('up')
    expect(sizeTone(leaf('-3'))).toBe('down')
    expect(sizeTone(leaf('0'))).toBeUndefined()
    expect(sizeTone(group(2))).toBeUndefined()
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
      'Unrealized P&L',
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
