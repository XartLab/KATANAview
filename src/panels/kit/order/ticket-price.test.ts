// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it, vi } from 'vite-plus/test'
import { createTicketPriceInbox } from './ticket-price'

it('新票据挂载只收到最后一次选价，同组别的票据和重挂载都不会再填', () => {
  const inbox = createTicketPriceInbox()
  const quote = { accountId: 'paper', instrument: 'BTCUSDT.P', price: '45270', group: null }
  const other = vi.fn()
  const receive = vi.fn()
  inbox.send('ticket', { ...quote, price: '45260' }, () => true)
  inbox.send('ticket', quote, () => true)
  inbox.subscribe('other', other)
  const unsubscribe = inbox.subscribe('ticket', receive)
  unsubscribe()
  inbox.subscribe('ticket', other)
  expect(receive).toHaveBeenCalledExactlyOnceWith(quote)
  expect(other).not.toHaveBeenCalled()
  inbox.send('ticket', quote, () => true)
  expect(other).toHaveBeenCalledExactlyOnceWith(quote)
  expect(receive).toHaveBeenCalledTimes(1)
})

it('订阅时再次核对目标，收件人与报价不匹配时不投递', () => {
  const inbox = createTicketPriceInbox()
  const receive = vi.fn()
  let matches = true
  inbox.send('ticket', { accountId: 'paper', instrument: 'ETHUSDT.OKX', price: '1500', group: 'A' }, () => matches)
  matches = false
  inbox.subscribe('ticket', receive)()
  matches = true
  inbox.subscribe('ticket', receive)
  expect(receive).not.toHaveBeenCalled()
})
