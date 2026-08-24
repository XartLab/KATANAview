// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const globalsCss = readFileSync(path.resolve(process.cwd(), 'app/globals.css'), 'utf8')
const webEmbedCss = readFileSync(
  path.resolve(process.cwd(), 'components/terminal/panels/web-embed.module.css'),
  'utf8',
)
const terminalCss = readFileSync(path.resolve(process.cwd(), 'app/terminal.css'), 'utf8')
const backtestCss = readFileSync(path.resolve(process.cwd(), 'app/backtest.css'), 'utf8')
const widgetCss = readFileSync(
  path.resolve(process.cwd(), 'public/tradingview-neutral.css'),
  'utf8',
)
const themeStyle = document.createElement('style')

beforeAll(() => {
  themeStyle.textContent = globalsCss.slice(globalsCss.indexOf(':root'), globalsCss.indexOf('* {'))
  document.head.append(themeStyle)
})

afterAll(() => {
  themeStyle.remove()
  document.documentElement.classList.remove('dark', 'tv')
})

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function declarationsFor(css: string, selector: string): Record<string, string> {
  const selectorPattern = new RegExp(
    `(?:^|\\n)${escapeRegExp(selector)}\\s*\\{([^}]*)\\}`,
    'g',
  )
  const declarations: Record<string, string> = {}

  for (const block of css.matchAll(selectorPattern)) {
    for (const declaration of block[1].matchAll(/^\s*([\w-]+)\s*:\s*([^;]+);/gm)) {
      declarations[declaration[1]] = declaration[2].trim()
    }
  }

  return declarations
}

function declarationsForSelectorList(css: string, selector: string): Record<string, string> {
  const declarations: Record<string, string> = {}
  for (const block of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const selectors = block[1]
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split(',')
      .map((item) => item.trim())
    if (!selectors.includes(selector)) continue

    for (const match of block[2].matchAll(/^\s*([\w-]+)\s*:\s*([^;]+);/gm)) {
      declarations[match[1]] = match[2].trim()
    }
  }
  return declarations
}

const rootTokens = declarationsFor(globalsCss, ':root')
const darkTokens = declarationsFor(globalsCss, '.dark')
const tvTokens = declarationsFor(globalsCss, '.tv')

function computedTheme(theme: 'light' | 'dark' | 'tv'): Record<string, string> {
  if (theme === 'light') return { ...rootTokens }
  return { ...rootTokens, ...(theme === 'dark' ? darkTokens : tvTokens) }
}

function resolvedTheme(theme: 'light' | 'dark' | 'tv'): Record<string, string> {
  document.documentElement.classList.remove('dark', 'tv')
  if (theme !== 'light') document.documentElement.classList.add(theme)
  const styles = getComputedStyle(document.documentElement)
  return Object.fromEntries(
    [
      '--md-sys-color-primary',
      '--md-sys-color-primary-container',
      '--md-sys-color-on-primary-container',
      '--md-sys-color-background',
      '--term-up',
      '--term-down',
    ].map((name) => [name, styles.getPropertyValue(name).trim()]),
  )
}

function hue(hex: string): number | null {
  const match = /^#([0-9a-f]{6})$/i.exec(hex)
  if (!match) return null

  const channels = [0, 2, 4].map((offset) =>
    Number.parseInt(match[1].slice(offset, offset + 2), 16) / 255,
  )
  const [red, green, blue] = channels
  const max = Math.max(...channels)
  const min = Math.min(...channels)
  const delta = max - min
  if (delta < 0.08) return null

  if (max === red) return (60 * ((green - blue) / delta) + 360) % 360
  if (max === green) return 60 * ((blue - red) / delta + 2)
  return 60 * ((red - green) / delta + 4)
}

describe('TradingView computed theme tokens', () => {
  it('maps UI chrome to the approved neutral hierarchy and keeps price direction semantic', () => {
    expect(computedTheme('tv')).toMatchObject({
      '--tv-color-disabled': '#636363',
      '--md-sys-color-primary': '#dbdbdb',
      '--md-sys-color-primary-container': '#2e2e2e',
      '--md-sys-color-on-primary-container': '#dbdbdb',
      '--md-sys-color-background': '#0f0f0f',
      '--md-sys-color-surface': '#0f0f0f',
      '--md-sys-color-surface-container-highest': '#2e2e2e',
      '--md-sys-color-outline': '#4a4a4a',
      '--md-sys-color-on-surface': '#dbdbdb',
      '--md-sys-color-on-surface-variant': '#8c8c8c',
      '--term-up': '#22ab94',
      '--term-down': '#f23645',
      '--term-chart-bg': '#0f0f0f',
      '--term-chart-grid': '#2e2e2e',
      '--term-chart-text': '#8c8c8c',
      '--term-up-container': '#123a34',
      '--term-on-up-container': '#8ee8d8',
      '--term-down-container': '#4b1b21',
      '--term-on-down-container': '#ffb3ba',
      '--term-series-accent': '#b388ff',
      '--term-series-secondary': '#ff9f43',
      '--link-group-b': '#b388ff',
    })
  })

  it('contains no blue or purple Material, surface, or chart-chrome tokens', () => {
    const uiChromeTokens = Object.entries(tvTokens).filter(
      ([name]) =>
        name === '--tv-color-disabled' ||
        name.startsWith('--md-sys-color-') ||
        name.startsWith('--term-chart-'),
    )
    const blueOrPurple = uiChromeTokens.filter(([, value]) => {
      const colorHue = hue(value)
      return colorHue !== null && colorHue >= 180 && colorHue <= 320
    })

    expect(blueOrPurple).toEqual([])
  })

  it('resolves the unchanged Bloomberg themes and the TV theme through the browser cascade', () => {
    const sequence = (['tv', 'dark', 'light', 'tv'] as const).map(resolvedTheme)

    expect(sequence[0]).toMatchObject({
      '--md-sys-color-primary': '#dbdbdb',
      '--md-sys-color-primary-container': '#2e2e2e',
      '--md-sys-color-on-primary-container': '#dbdbdb',
      '--md-sys-color-background': '#0f0f0f',
      '--term-up': '#22ab94',
      '--term-down': '#f23645',
    })
    expect(sequence[1]).toMatchObject({
      '--md-sys-color-primary': '#ffb443',
      '--md-sys-color-background': '#0a0804',
      '--term-up': '#4ee38a',
      '--term-down': '#ff5449',
    })
    expect(sequence[2]).toMatchObject({
      '--md-sys-color-primary': '#8a5100',
      '--md-sys-color-background': '#fff8f2',
      '--term-up': '#006d3d',
      '--term-down': '#ba1a1a',
    })
    expect(sequence[3]).toEqual(sequence[0])
  })
})

describe('TradingView WEB frame', () => {
  it('neutralizes the legacy frame and Go action only under .tv', () => {
    expect(declarationsFor(webEmbedCss, '.frameWrap').background).toBe('#0b0d12')
    expect(declarationsFor(webEmbedCss, ':global(.tv) .frameWrap').background).toBe('#0f0f0f')
    expect(declarationsFor(webEmbedCss, ':global(.tv) .goBtn')).toMatchObject({
      'border-color': 'var(--md-sys-color-primary-container)',
      background: 'var(--md-sys-color-primary-container)',
      color: 'var(--md-sys-color-on-primary-container)',
    })
  })
})

describe('TradingView selected and action chrome', () => {
  it('uses the neutral selected container for every primary-filled interaction', () => {
    const selectors = [
      '.tv .brand-block',
      '.tv .chip-btn.chip-active',
      '.tv .tape-freeze-badge',
      '.tv .kd-surface-btn.is-active',
      '.tv .kd-lab-run-btn',
      '.tv .dom-fast-volume-btn.is-active',
    ]

    for (const selector of selectors) {
      expect(declarationsForSelectorList(terminalCss, selector)).toMatchObject({
        background: 'var(--md-sys-color-primary-container)',
        color: 'var(--md-sys-color-on-primary-container)',
      })
    }
  })

  it('keeps selected borders, chart canvas, strong dividers, and disabled text neutral', () => {
    expect(declarationsForSelectorList(terminalCss, '.tv .chip-btn.chip-active')).toMatchObject({
      'border-color': 'var(--md-sys-color-primary-container)',
    })
    expect(
      declarationsForSelectorList(terminalCss, '.tv .dom-fast-volume-btn.is-active'),
    ).toMatchObject({
      'border-color': 'var(--md-sys-color-primary-container)',
    })
    expect(declarationsForSelectorList(terminalCss, '.tv .chart-area')).toMatchObject({
      background: 'var(--term-chart-bg)',
    })
    expect(declarationsForSelectorList(terminalCss, '.tv .command-bar')).toMatchObject({
      'border-bottom-color': 'var(--md-sys-color-outline)',
    })
    expect(declarationsForSelectorList(terminalCss, '.tv button:disabled')).toMatchObject({
      color: 'var(--tv-color-disabled)',
    })
  })

  it('keeps backtest selected chrome neutral', () => {
    expect(declarationsForSelectorList(backtestCss, '.tv .bt-brand-block')).toMatchObject({
      background: 'var(--md-sys-color-primary-container)',
      color: 'var(--md-sys-color-on-primary-container)',
    })
    expect(declarationsForSelectorList(backtestCss, '.tv .bt-chip.active')).toMatchObject({
      background: 'var(--md-sys-color-primary-container)',
      'border-color': 'var(--md-sys-color-primary-container)',
    })
    expect(declarationsForSelectorList(backtestCss, '.tv .bt-topbar')).toMatchObject({
      'border-bottom-color': 'var(--md-sys-color-outline)',
    })
  })

  it('keeps the selected TradingView theme row transparent like the reference UI', () => {
    expect(
      declarationsForSelectorList(terminalCss, '.tv .theme-selector md-menu-item'),
    ).toMatchObject({
      '--md-menu-item-selected-container-color': 'transparent',
      '--md-menu-item-selected-label-text-color': 'var(--md-sys-color-on-surface)',
      '--md-menu-item-hover-state-layer-color': 'var(--md-sys-color-on-surface)',
      '--md-menu-item-hover-state-layer-opacity': '0.08',
    })
  })

  it('keeps proprietary widget chrome CSS free of blue and purple', () => {
    const blueOrPurple = [...widgetCss.matchAll(/#[0-9a-f]{6}/gi)]
      .map(([color]) => color)
      .filter((color) => {
        const colorHue = hue(color)
        return colorHue !== null && colorHue >= 180 && colorHue <= 320
      })
    expect(blueOrPurple).toEqual([])
  })
})
