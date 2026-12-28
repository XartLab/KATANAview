// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { BTC_PERP } from '@katanaview/ledger/testing'
import { type Trade, type Trip } from '@katanaview/ledger'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { i18n } from '../src/i18n/i18n'
import { checkResult, createBook, type BoardBook } from '../design/account-board/book'
import { JourneyReview, useJourneyRows } from '../design/account-board/JourneyReview'

function Page({ book }: { book: BoardBook }) {
  const rows = useJourneyRows(book)
  return createElement(
    'div',
    { 'data-closed': rows.length },
    createElement(JourneyReview, { book, rows, onReturn: () => {} }),
  )
}

const render = (book: BoardBook) =>
  renderToStaticMarkup(createElement(I18nProvider, { i18n }, createElement(Page, { book })))

describe('白板单笔复盘读取本次模拟账户的台账', () => {
  it('减仓未清零不算一笔，平仓后显示原始成交、手续费和扣费后的盈亏', async () => {
    const book = await createBook(true)
    try {
      const account = book.accounts[0].id
      const instrument = BTC_PERP.ref
      const fill = (side: 'buy' | 'sell', qty: string, price: number) => {
        book.print(instrument, price, 1)
        checkResult(book.gateway.place({ account, instrument, side, qty, type: 'market' }, 'ui'))
        book.print(instrument, price, 1)
      }
      expect(render(book)).toContain('返回看盘')
      fill('buy', '0.003', 96000)
      fill('sell', '0.001', 96100)
      expect(render(book)).toContain('data-closed="0"')
      fill('sell', '0.002', 96200)
      const html = render(book)
      expect(html).toContain('data-closed="1"')
      expect(html).toContain('最近平仓')
      expect(html).toContain('最近平仓 · BTCUSDT.P · 做多')
      expect(html).toContain('96,100.0')
      expect(html).toContain('96,200.0')
      expect(html).toContain('0.003')
      const [trip] = book.ledger.queryAll({ kind: 'trips', account }) as Trip[]
      const trades = book.ledger.queryAll({ kind: 'trades', account }) as Trade[]
      expect(trades).toHaveLength(3)
      for (const trade of trades) {
        expect(html).toContain(trade.id)
        expect(trade.orderId).toBeTruthy()
        expect(html).toContain(trade.orderId!)
      }
      expect(trip.fees).toHaveLength(1)
      expect(html).toContain(trip.fees[0].amount)
      expect(html).toContain(trip.net)
    } finally {
      book.gateway.dispose()
      book.ledger.close()
    }
  })

  it('多品种按平仓时间展示，SIM-B 的历史和未平仓交易不计入本次复盘', async () => {
    const book = await createBook()
    try {
      const html = render(book)
      expect(html).toContain('data-closed="5"')
      expect(html).not.toContain('SIM-B')
      expect(html).toContain('ETHUSDT.P')
      expect(html).not.toContain('95,389.4')
      expect(html).toContain('94,025.5')
    } finally {
      book.gateway.dispose()
      book.ledger.close()
    }
  })
})
