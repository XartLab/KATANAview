// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { BlockedSellButton } from './BlockedSell'

describe('下单面板卖不了时的卖出钮', () => {
  it('灰着、写着原因，读屏经 aria-describedby 读到', () => {
    const html = renderToStaticMarkup(<BlockedSellButton label="卖出" reason="先撤单再卖" />)
    const button = html.match(/<button[^>]*>/)?.[0]
    expect(button).toContain('disabled=""')
    expect(html).toContain('>卖出</button>')
    const described = button?.match(/aria-describedby="([^"]+)"/)?.[1]
    expect(html).toContain(`id="${described}"`)
    expect(html).toContain('>先撤单再卖</p>')
  })
})
