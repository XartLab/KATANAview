// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { accountColumnSpecs } from '../accounts/accounts-columns'
import { positionColumnSpecs } from '../positions/positions-columns'
import { orderColumnSpecs, sliceColumnSpecs } from './orders-columns'
import { tradeColumnSpecs } from './trades-columns'

it('台账收列时保留标识和操作，执行进度沿用数量列优先级', () => {
  for (const [specs, required] of [
    [positionColumnSpecs, ['instrument', 'close']],
    [orderColumnSpecs, ['instrument', 'state', 'action']],
    [sliceColumnSpecs, ['instrument', 'state', 'action']],
    [tradeColumnSpecs, ['instrument', 'time']],
    [accountColumnSpecs, ['account', 'status']],
  ] as const) {
    expect(specs.filter((c) => c.fixed || c.keepVisible).map((c) => c.id)).toEqual(
      expect.arrayContaining([...required]),
    )
    expect(specs.flatMap((c) => c.priority ?? []).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5])
  }
})
