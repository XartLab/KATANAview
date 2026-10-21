// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { venueById } from '@katanaview/market'
import { VenueLogo } from './VenueLogo'

describe('交易所 logo', () => {
  it('开源库里有的用 logo（Binance、Hyperliquid）', () => {
    for (const id of ['binance', 'okx', 'hyperliquid']) {
      const html = renderToStaticMarkup(<VenueLogo venue={venueById(id)!} />)
      expect(html, id).toContain('<svg')
      expect(html, id).toContain('kc-venue-logo')
    }
  })

  it('没有 logo 的退回字母块（CME、上交所）', () => {
    expect(renderToStaticMarkup(<VenueLogo venue={venueById('cme')!} />)).toContain('>CM<')
    expect(renderToStaticMarkup(<VenueLogo venue={venueById('sse')!} />)).toContain('>沪<')
  })
})
