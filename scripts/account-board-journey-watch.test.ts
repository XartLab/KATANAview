// SPDX-License-Identifier: AGPL-3.0-only
import { BTC_PERP, ETH_PERP } from '@katanaview/ledger/testing'
import { expect, it, vi } from 'vite-plus/test'
import { journeyTape } from '../design/account-board/JourneyWatch'

it('白板逐笔按合约去重，同价新成交推进撮合，晚到的旧数据不倒退', () => {
  const print = vi.fn()
  const btc = journeyTape({ print }, BTC_PERP.ref)
  const eth = journeyTape({ print }, ETH_PERP.ref)
  const first = { id: 'a', time: 100, price: 100, amount: 0.05 }
  btc([first, first, { ...first, id: 'b' }])
  btc([{ ...first, time: 101, id: 'c' }, first, { ...first, time: 102, price: 0 }])
  eth([
    { ...first, price: 50, amount: 0 },
    { ...first, price: 50, amount: 0.3 },
  ])
  expect(print.mock.calls).toEqual([
    [BTC_PERP.ref, 100, 0.05],
    [BTC_PERP.ref, 100, 0.05],
    [BTC_PERP.ref, 100, 0.05],
    [ETH_PERP.ref, 50, 0.3],
  ])
})
