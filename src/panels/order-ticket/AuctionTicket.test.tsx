// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '@lingui/core'
import { I18nProvider } from '@lingui/react'
import { dec, type PaperMeta } from '@katanaview/ledger'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import type { Sellable } from '../ledger-tables/ashare-sellable'
import { AuctionTicket } from './AuctionTicket'

const paper = {
  market: 'ashare',
  commissionRate: '0.00025',
  commissionMin: '5',
  stampRate: '0.0005',
  transferRate: '0.00001',
  slippageBps: '0',
} as unknown as PaperMeta

/** 「卖出」那一格的标签（持仓都是 100 股）。 */
function sellToggle(sellable: Pick<Sellable, 'qty' | 'blocked'>): string {
  const html = renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <AuctionTicket
        account={{ id: 'a1', currency: 'CNY', paper }}
        instrument="605990.XSHG"
        tif="at_close"
        last="10"
        tickSize="0.01"
        lot={{ min: 100, step: 100 }}
        available={null}
        held={dec('100')}
        sellable={sellable}
        target={null}
        pricePlaces={2}
        defaultQty="100"
        busy={false}
        locked={null}
        onSubmit={() => {}}
      />
    </I18nProvider>,
  )
  const tag = html.match(/<button[^>]*>(?:(?!<\/button>).)*卖出/g)?.at(-1)
  if (!tag) throw new Error('没有找到「卖出」')
  return tag.slice(tag.lastIndexOf('<button'))
}

describe('集合竞价单的「卖出」', () => {
  it('有持仓但一股都卖不了：灰着，写原因', () => {
    expect(sellToggle({ qty: '0', blocked: 't1' })).toMatch(/disabled=""/)
    expect(sellToggle({ qty: '0', blocked: 't1' })).toContain('下一个交易日')
    expect(sellToggle({ qty: '0', blocked: 'reserved' })).toContain('撤单')
  })

  it('有能卖的就能选', () => {
    expect(sellToggle({ qty: '100', blocked: null })).not.toMatch(/disabled=""/)
  })
})
