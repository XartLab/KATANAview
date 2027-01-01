// SPDX-License-Identifier: AGPL-3.0-only
import type { Drawing } from '@katanaview/chart'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { COMPARE_REF } from './appearance/compare'
import { objectRows } from './object-rows'

beforeAll(() => activateLocale('zh-CN'))

const line = (id: string, extra: Partial<Drawing> = {}) =>
  ({ id, kind: 'trend-line', points: [], style: {}, ...extra }) as unknown as Drawing

describe('对象树的行', () => {
  it('数据源、比较品种、指标、绘图依次排；绘图用工具名，起过名的用名字', () => {
    const rows = objectRows(
      'BTC-USDT.OKX',
      '1m',
      [
        { id: 'l1', ref: 'bid-ask', hidden: false },
        { id: 'l2', ref: COMPARE_REF, hidden: true, params: { symbol: 'ETH-USDT.OKX', axis: 'new' } },
      ],
      [line('d1', { locked: true }), line('d2', { name: 'neckline', hidden: true })],
    )
    expect(rows.map((row) => [row.section, row.id, row.name, row.hidden, row.locked])).toEqual([
      ['source', 'source', 'BTC-USDT.OKX', false, false],
      ['compare', 'l2', 'ETH-USDT.OKX', true, false],
      ['indicator', 'l1', '主买主卖量', false, false],
      ['drawing', 'd1', '趋势线', false, true],
      ['drawing', 'd2', 'neckline', true, false],
    ])
    expect(rows[0].note).toBe('1m')
    expect(rows[1].note).toBe('新价格坐标轴')
  })

  it('指标的备注写位置的显示名（叠加、副图），不写内部代号', () => {
    const rows = objectRows('BTC-USDT.OKX', '1m', [{ id: 'l1', ref: 'ema', hidden: false }], [])
    expect(rows.find((row) => row.id === 'l1')?.note).toBe('叠加')
  })

  it('主图叠加和绘图留在主图，独立指标与比较品种各有副图', () => {
    const rows = objectRows(
      null,
      '1m',
      [
        { id: 'ema1', ref: 'ema', hidden: false },
        { id: 'rsi1', ref: 'rsi', hidden: false },
        { id: 'ref1', ref: COMPARE_REF, params: { axis: 'pane' }, hidden: false },
      ],
      [line('line1')],
    )
    expect(rows.map((row) => [row.id, row.paneId])).toEqual([
      ['source', undefined],
      ['ref1', 'ref1'],
      ['ema1', undefined],
      ['rsi1', 'rsi1'],
      ['line1', undefined],
    ])
  })

  it('没选品种时数据源写未选品种', () => {
    expect(objectRows(null, '1m', [], [])[0].name).toBe('未选品种')
  })
})
