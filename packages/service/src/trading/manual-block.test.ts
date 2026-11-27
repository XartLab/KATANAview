// SPDX-License-Identifier: AGPL-3.0-only
import { MANUAL_BLOCKED_VENUES, manualBlockOf } from '@katanaview/execution'
import { CN_VENUES } from '@katanaview/market/catalog'
import { describe, expect, it } from 'vite-plus/test'

// A 股不收手动单（#2396）：网关里那份场所表（执行包不引市场包，自己写了一份）要和市场包的 CN_VENUES 一致，界面那份（src/panels/kit/manual-trading.ts）读的就是 CN_VENUES。
describe('A 股不收手动单：网关与市场包的场所表一致', () => {
  it('网关不收手动单的场所就是沪、深、北三家', () => {
    expect([...MANUAL_BLOCKED_VENUES].sort()).toEqual([...CN_VENUES].sort())
  })

  it('每一家的品种网关都拒，加密与美股不拒', () => {
    for (const venue of CN_VENUES) expect(manualBlockOf(`123456.${venue}`)).not.toBeNull()
    for (const ref of ['BTCUSDT.BINANCE', 'AAPL.XNAS', 'sim1']) expect(manualBlockOf(ref)).toBeNull()
  })
})
