// SPDX-License-Identifier: AGPL-3.0-only
import { selfHosted } from '@katana-ui/logos'
import { LogoProvider } from '@katana-ui/logos/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { joinBeat, liveSrc, StockLogo } from './StockLogo'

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

  it('悬停换成会动的那份：单独一个地址，不跟静图共用；不是 svg 的不变', () => {
    expect(liveSrc('/logos/600519.XSHG.svg')).toBe('/logos/600519.XSHG.svg?live#live')
    expect(liveSrc('data:image/png;base64,AA')).toBe('data:image/png;base64,AA')
  })

  it('没下过图：退回题材图标', () => {
    expect(renderToStaticMarkup(<StockLogo symbol="600519.SH">{mark}</StockLogo>)).toBe('<i>题材</i>')
  })
})

describe('平时轮流动', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('一百枚里只有一枚露着：每一轮都动它；没有露着的就不动；都走了停掉定时器', () => {
    vi.useFakeTimers()
    let report: (entries: { target: Element; isIntersecting: boolean }[]) => void = () => undefined
    const disconnect = vi.fn()
    vi.stubGlobal('document', { hidden: false })
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: typeof report) {
          report = callback
        }
        observe() {}
        unobserve() {}
        disconnect = disconnect
      },
    )
    const images = Array.from({ length: 100 }, () => ({ animate: vi.fn() }) as unknown as Element)
    const leaves = images.map(joinBeat)
    const [shown, ...rest] = images
    report([...rest.map((target) => ({ target, isIntersecting: false })), { target: shown!, isIntersecting: true }])
    vi.advanceTimersByTime(1500 * 20)
    expect(shown!.animate).toHaveBeenCalledTimes(20)
    for (const image of rest) expect(image.animate).not.toHaveBeenCalled()

    report([{ target: shown!, isIntersecting: false }])
    vi.advanceTimersByTime(1500 * 5)
    expect(shown!.animate).toHaveBeenCalledTimes(20)

    for (const leave of leaves) leave()
    expect(disconnect).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })
})
