// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { liftColumn, resultRows, rowKey } from './result-rows'
import { freezeCells, type ScanHit } from './scan-model'

const hit = (symbol: string): ScanHit => ({
  symbol,
  name: null,
  time: 0,
  values: [1],
  previous: [1],
  last: { open: 1, high: 1, low: 1, close: 1, volume: 1, prevClose: 1, amount: 1 },
})

const frozen = freezeCells(hit('X'), { status: 'pending' })

describe('结果表的行', () => {
  it('命中的在前；失效行按落空时刻分节接在表尾，同一时刻一节', () => {
    const rows = resultRows(
      [hit('A')],
      [
        { last: hit('C'), lastHitAt: 1, frozen, missedAt: 30 },
        { last: hit('B'), lastHitAt: 1, frozen, missedAt: 20 },
        { last: hit('D'), lastHitAt: 1, frozen, missedAt: 20 },
      ],
    )
    expect(rows.map((row) => `${row.kind}:${rowKey(row)}`)).toEqual([
      'hit:A',
      'section:§expired:30',
      'expired:C',
      'section:§expired:20',
      'expired:B',
      'expired:D',
    ])
  })

  it('列搬到结果行上：品种行照原样读，分节标题行给空；导出时分节标题写在给了 csvSection 的列', () => {
    const column = liftColumn(
      { id: 'symbol', text: (row) => row.symbol, sort: (row) => row.symbol },
      () => '10:32 那次起不再命中',
    )
    const [first, section, expired] = resultRows([hit('A')], [{ last: hit('B'), lastHitAt: 1, frozen, missedAt: 5 }])
    expect(column.text?.(first)).toBe('A')
    expect(column.text?.(expired)).toBe('B')
    expect(column.text?.(section)).toBe('')
    expect(column.sort?.(section)).toBeUndefined()
    expect(column.csv?.(section)).toBe('10:32 那次起不再命中')
    expect(column.csv?.(expired)).toBe('B')
    const plain = liftColumn({ id: 'name', text: (row) => row.symbol })
    expect(plain.csv).toBeUndefined()
  })
})
