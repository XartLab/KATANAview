// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { levelPnl, positionIndex, type DomPosition } from './dom-position'

const long: DomPosition = { qty: 3, avg: 100.07, size: 1, inverse: false, label: '多 3' }

describe('盘口上的持仓（#1732 F8）', () => {
  it('均价按合并后的档位往下归', () => {
    expect(positionIndex(long, 0.1, 1)).toBe(1001)
    expect(positionIndex(long, 0.1, 5)).toBe(200)
  })
  it('每一档平仓的盈亏：线性合约 = 量 ×（价 − 均价）× 乘数；反向合约以基础币计；价不是正数是 null', () => {
    expect(levelPnl(long, 101.07)).toBeCloseTo(3)
    expect(levelPnl({ ...long, qty: -2, size: 10 }, 99.07)).toBeCloseTo(20)
    expect(levelPnl({ qty: 100, avg: 50_000, size: 1, inverse: true, label: '' }, 100_000)).toBeCloseTo(0.001)
    expect(levelPnl(long, 0)).toBeNull()
  })
})
