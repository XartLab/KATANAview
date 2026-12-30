// SPDX-License-Identifier: AGPL-3.0-only
import type { Instrument } from '@katanaview/market/instruments'
import { describe, expect, it } from 'vite-plus/test'
import { contractLot, contractsHint } from './contract-lot'

const perp = (patch: Partial<Instrument>) => patch as Instrument

describe('账户与持仓面板的张数', () => {
  it('目录给了合约大小：单位是标的，多空都按张数写', () => {
    const lot = contractLot(perp({ unitOfMeasureQty: 0.1, unitOfMeasure: 'ETH', contractMultiplier: 1 }))!
    expect(lot).toEqual({ unit: 'ETH', size: 0.1 })
    expect(contractsHint('0.069', lot)).toBe('0.69 张')
    expect(contractsHint('-0.069', lot)).toBe('0.69 张')
  })

  it('没给合约大小或单位：什么都不加', () => {
    expect(contractLot(undefined)).toBeNull()
    expect(contractLot(perp({ unitOfMeasure: 'ETH' }))).toBeNull()
    expect(contractLot(perp({ contractMultiplier: 100 }))).toBeNull()
  })
})
