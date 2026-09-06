// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  __resetWebComponentScriptCacheForTests,
  ensureWebComponentDefined,
  mountIframeWidgetScript,
} from './script-loader'

describe('mountIframeWidgetScript', () => {
  let outer: HTMLElement

  beforeEach(() => {
    outer = document.createElement('div')
    document.body.appendChild(outer)
  })

  afterEach(() => {
    outer.remove()
  })

  it('builds the official container/__widget/copyright/script structure with the JSON config as the script text', () => {
    mountIframeWidgetScript(outer, 'https://example.com/w.js', { symbol: 'NASDAQ:AAPL' }, '品种速览', vi.fn(), vi.fn())

    expect(outer.querySelector(':scope > .tradingview-widget-container')).toBeTruthy()
    expect(outer.querySelector('.tradingview-widget-container__widget')).toBeTruthy()
    expect(outer.querySelector('.tradingview-widget-copyright a[href="https://www.tradingview.com/"]')?.textContent).toContain(
      '品种速览',
    )
    const script = outer.querySelector('script') as HTMLScriptElement
    expect(script).toBeTruthy()
    expect(script.src).toBe('https://example.com/w.js')
    expect(JSON.parse(script.text)).toEqual({ symbol: 'NASDAQ:AAPL' })
  })

  it('fires onLoad only when the script dispatches a load event (never assumed on mount)', () => {
    const onLoad = vi.fn()
    const onError = vi.fn()
    mountIframeWidgetScript(outer, 'https://example.com/w.js', {}, 'x', onLoad, onError)
    expect(onLoad).not.toHaveBeenCalled()
    const script = outer.querySelector('script') as HTMLScriptElement
    script.dispatchEvent(new Event('load'))
    expect(onLoad).toHaveBeenCalledTimes(1)
    expect(onError).not.toHaveBeenCalled()
  })

  it('fires onError on a script error event', () => {
    const onError = vi.fn()
    mountIframeWidgetScript(outer, 'https://example.com/w.js', {}, 'x', vi.fn(), onError)
    const script = outer.querySelector('script') as HTMLScriptElement
    script.dispatchEvent(new Event('error'))
    expect(onError).toHaveBeenCalledTimes(1)
  })

  it('remounting tears down the previous subtree instead of stacking duplicates — the golden regression for the outerHTML-replacement bug', () => {
    // TradingView's own script replaces the `__widget` div's outerHTML wholesale (verified via
    // live browser QA network+DOM inspection, see receipt) — simulate that external mutation
    // here to prove a remount still tears down cleanly instead of erroring on a ghost node.
    mountIframeWidgetScript(outer, 'https://example.com/a.js', {}, 'x', vi.fn(), vi.fn())
    const replacedByTv = document.createElement('iframe')
    outer.querySelector('.tradingview-widget-container__widget')!.replaceWith(replacedByTv)

    expect(() => {
      mountIframeWidgetScript(outer, 'https://example.com/b.js', {}, 'x', vi.fn(), vi.fn())
    }).not.toThrow()

    const scripts = outer.querySelectorAll('script')
    expect(scripts.length).toBe(1)
    expect((scripts[0] as HTMLScriptElement).src).toBe('https://example.com/b.js')
  })

  it('cleanup tears down the entire subtree, including whatever TV mutated it into', () => {
    const cleanup = mountIframeWidgetScript(outer, 'https://example.com/w.js', {}, 'x', vi.fn(), vi.fn())
    outer.querySelector('.tradingview-widget-container__widget')!.replaceWith(document.createElement('iframe'))
    cleanup()
    expect(outer.childElementCount).toBe(0)
  })
})

describe('ensureWebComponentDefined', () => {
  beforeEach(() => {
    __resetWebComponentScriptCacheForTests()
  })

  it('appends exactly one module script to <head> even for concurrent callers with the same src', async () => {
    const tag = `tv-test-a-${Math.random().toString(36).slice(2)}`
    const src = `https://example.com/${tag}.js`

    const p1 = ensureWebComponentDefined(tag, src)
    const p2 = ensureWebComponentDefined(tag, src)

    const scripts = document.head.querySelectorAll(`script[src="${src}"]`)
    expect(scripts.length).toBe(1)

    const script = scripts[0] as HTMLScriptElement
    script.dispatchEvent(new Event('load'))
    // whenDefined() only resolves once the (would-be, in real life) TV script actually
    // registers the custom element — simulate that here.
    class Stub extends HTMLElement {}
    customElements.define(tag, Stub)

    await expect(p1).resolves.toBeUndefined()
    await expect(p2).resolves.toBeUndefined()
  })

  it('resolves immediately without appending a script if the element is already defined', async () => {
    const tag = `tv-test-b-${Math.random().toString(36).slice(2)}`
    class Stub extends HTMLElement {}
    customElements.define(tag, Stub)

    await expect(ensureWebComponentDefined(tag, `https://example.com/${tag}.js`)).resolves.toBeUndefined()
    expect(document.head.querySelectorAll(`script[src="https://example.com/${tag}.js"]`).length).toBe(0)
  })

  it('rejects on script error and allows a fresh retry afterwards', async () => {
    const tag = `tv-test-c-${Math.random().toString(36).slice(2)}`
    const src = `https://example.com/${tag}.js`

    const first = ensureWebComponentDefined(tag, src)
    const script = document.head.querySelector(`script[src="${src}"]`) as HTMLScriptElement
    script.dispatchEvent(new Event('error'))
    await expect(first).rejects.toThrow()

    const retry = ensureWebComponentDefined(tag, src)
    const scripts = document.head.querySelectorAll(`script[src="${src}"]`)
    expect(scripts.length).toBe(1) // failed one is not removed from DOM, but a fresh promise/script backs the retry
    scripts[0].dispatchEvent(new Event('load'))
    class Stub extends HTMLElement {}
    customElements.define(tag, Stub)
    await expect(retry).resolves.toBeUndefined()
  })
})
