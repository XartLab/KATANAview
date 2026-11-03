// SPDX-License-Identifier: AGPL-3.0-only
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { labelText } from '../kit/label-text'
import type { BookRow } from '../ledger-tables/position-book'
import { positionColumnSpecs, sizeText } from './positions-columns'

// 仓位簿的列名与文字切到英文（#1533）。

const group = (holdings: number) => ({ qty: null, holdings }) as unknown as BookRow

describe('仓位簿的列（中文）', () => {
  it('列名是中文，分组行写「N 仓位」', () => {
    expect(positionColumnSpecs.map((column) => labelText(column.label)).slice(0, 3)).toEqual([
      '代码 · 名称',
      '仓位 / 可卖',
      '在途',
    ])
    expect(sizeText(group(3))).toBe('3 仓位')
  })
})

describe('仓位簿的列切到英文', () => {
  beforeAll(() => activateLocale('en'))
  afterAll(() => activateLocale('zh-CN'))

  it('列名是英文：代码 = Symbol，仓位 = Position', () => {
    expect(positionColumnSpecs.map((column) => labelText(column.label))).toEqual([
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
})
