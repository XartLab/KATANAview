// SPDX-License-Identifier: AGPL-3.0-only
import { BTC_PERP, ETH_PERP } from '@katanaview/ledger/testing'
import { expect, it, onTestFinished } from 'vite-plus/test'
import { openJourney } from '../design/account-board/journey-session'

it('交易白板用一组联动面板切换品种，不更换账户或自动下单', async () => {
  const journey = await openJourney()
  onTestFinished(journey.dispose)
  const { book, controller } = journey
  const second = await openJourney()
  onTestFinished(second.dispose)
  journey.quantity.rememberQty(BTC_PERP.ref, '0.03')
  expect(journey.quantity.rememberedQty(BTC_PERP.ref)).toBe('0.03')
  expect(journey.quantity.rememberedQty(ETH_PERP.ref)).toBeNull()
  expect(second.quantity.rememberedQty(BTC_PERP.ref)).toBeNull()
  const id = book.selected.state.id
  const panels = () => controller.activeWorkspace().layout.panes.flatMap((pane) => pane.widgets)
  expect(
    panels()
      .map((panel) => panel.kind)
      .sort(),
  ).toEqual(['accounts', 'chart', 'orderBook', 'orderTicket'])
  for (const ref of [BTC_PERP.ref, ETH_PERP.ref, BTC_PERP.ref]) {
    expect(journey.select(ref).ok).toBe(true)
    for (const panel of panels().filter((item) => item.kind !== 'accounts')) expect(panel.symbol).toBe(ref)
    expect(book.selected.state.id).toBe(id)
    expect(book.ledger.queryAll({ kind: 'orders', account: id })).toEqual([])
  }
})
