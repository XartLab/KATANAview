// SPDX-License-Identifier: AGPL-3.0-only
import { clientOrderIdOf } from '@katanaview/execution'
import { DatabaseSync } from 'node:sqlite'
import { expect, it, vi } from 'vite-plus/test'
import { createInlineOkx, INLINE_REF } from '../dev/okx-inline-rig.ts'
import { until } from '../dev/okx-rig.ts'

it('平仓撤掉残单后，后续普通回报重新合成一个事务', async () => {
  const okx = createInlineOkx(clientOrderIdOf)
  const s = await okx.start(':memory:')
  try {
    await until(() => [...s.records.accounts.values()].some((a) => a.venue?.link === 'connected'), '账户连上')
    const account = [...s.records.accounts.keys()][0]
    okx.trade('buy')
    const id = okx.place('sell', { ordType: 'stop' })
    await until(() => s.records.trades.size === 1 && s.records.orders.size === 2, '持仓和挂单入账')
    expect(await s.request('position.close', { account, instrument: INLINE_REF })).toMatchObject({ ok: true })
    await until(
      () => [...s.records.orders.values()].some((o) => o.exchangeOrderId === id && o.state === 'canceled'),
      '残单已撤',
    )
    const exec = vi.spyOn(DatabaseSync.prototype, 'exec')
    okx.trade('buy')
    await until(() => s.records.trades.size === 3, '再次买入')
    expect(exec.mock.calls.filter(([sql]) => sql === 'COMMIT')).toHaveLength(1)
  } finally {
    vi.restoreAllMocks()
    s.close()
  }
})

it('重连补到的成交先交给台账，再查这一轮是否核全', async () => {
  const okx = createInlineOkx(clientOrderIdOf)
  const s = await okx.start(':memory:')
  try {
    await until(() => [...s.records.accounts.values()].some((a) => a.venue?.checkedTo), '首次核全')
    s.link('down')
    okx.trade('buy')
    const snapshot = vi.spyOn(s.trading.reports, 'snapshot')
    const state = vi.spyOn(s.trading.reports, 'fillsState')
    s.link('up')
    await until(() => s.records.trades.size === 1 && state.mock.calls.some(([, keys]) => keys), '重连补齐成交')
    const submitted = snapshot.mock.calls.findIndex(([, data]) => data.audit !== undefined)
    const checked = state.mock.calls.findIndex(([, keys]) => keys !== undefined)
    expect(snapshot.mock.invocationCallOrder[submitted]).toBeLessThan(state.mock.invocationCallOrder[checked]!)
  } finally {
    vi.restoreAllMocks()
    s.close()
  }
})
