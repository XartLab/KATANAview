// SPDX-License-Identifier: AGPL-3.0-only
import { selfHosted } from '@katana-ui/logos'
import { LogoProvider } from '@katana-ui/logos/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { StockLogo } from './StockLogo'

const mark = <i>题材</i>

describe('股票的公司 logo', () => {
  it('下过图：按代码画公司 logo，不画题材图标', () => {
    const html = renderToStaticMarkup(
      <LogoProvider providers={[selfHosted({ baseUrl: '/logos' })]}>
        <StockLogo symbol="600519.SH">{mark}</StockLogo>
      </LogoProvider>,
    )
    expect(html).toContain('src="/logos/600519.XSHG.svg"')
    expect(html).not.toContain('题材')
  })

  it('没下过图：退回题材图标', () => {
    expect(renderToStaticMarkup(<StockLogo symbol="600519.SH">{mark}</StockLogo>)).toBe('<i>题材</i>')
  })
})
