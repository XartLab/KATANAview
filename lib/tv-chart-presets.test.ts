import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const presetsSource = readFileSync(
  new URL('../packages/tv-chart/src/theme/presets.ts', import.meta.url),
  'utf8',
)

function objectBodyAfter(marker: string): string {
  const markerIndex = presetsSource.indexOf(marker)
  if (markerIndex < 0) throw new Error(`Missing source marker: ${marker}`)

  const openIndex = presetsSource.indexOf('{', markerIndex + marker.length)
  if (openIndex < 0) throw new Error(`Missing object after source marker: ${marker}`)

  let depth = 0
  for (let index = openIndex; index < presetsSource.length; index += 1) {
    if (presetsSource[index] === '{') depth += 1
    if (presetsSource[index] === '}') depth -= 1
    if (depth === 0) return presetsSource.slice(openIndex + 1, index)
  }

  throw new Error(`Unclosed object after source marker: ${marker}`)
}

function stringProperties(body: string): Record<string, string> {
  return Object.fromEntries(
    [...body.matchAll(/^\s*([\w]+):\s*'([^']+)',?$/gm)].map((match) => [match[1], match[2]]),
  )
}

function overrideAssignments(): Record<string, string> {
  const body = objectBodyAfter('export function buildOverrides')
  return Object.fromEntries(
    [...body.matchAll(/^\s*'([^']+)':\s*([^,]+),$/gm)].map((match) => [
      match[1],
      match[2].trim(),
    ]),
  )
}

describe('TradingView chart preset source contract', () => {
  it('uses the neutral dark palette and standard rising/falling semantics', () => {
    expect(stringProperties(objectBodyAfter('export const DARK_PALETTE'))).toEqual({
      background: '#0f0f0f',
      grid: '#2e2e2e',
      text: '#8c8c8c',
      up: '#22ab94',
      down: '#f23645',
    })
  })

  it('maps the palette to every required pane, scale, body, border, and wick override', () => {
    expect(overrideAssignments()).toEqual({
      'paneProperties.background': 'p.background',
      'paneProperties.backgroundType': "'solid'",
      'paneProperties.vertGridProperties.color': 'p.grid',
      'paneProperties.horzGridProperties.color': 'p.grid',
      'scalesProperties.textColor': 'p.text',
      'scalesProperties.lineColor': 'p.grid',
      'mainSeriesProperties.candleStyle.upColor': 'p.up',
      'mainSeriesProperties.candleStyle.downColor': 'p.down',
      'mainSeriesProperties.candleStyle.borderUpColor': 'p.up',
      'mainSeriesProperties.candleStyle.borderDownColor': 'p.down',
      'mainSeriesProperties.candleStyle.wickUpColor': 'wickUp',
      'mainSeriesProperties.candleStyle.wickDownColor': 'wickDown',
    })
    expect(presetsSource).toContain('const wickUp = p.wickUp ?? p.up;')
    expect(presetsSource).toContain('const wickDown = p.wickDown ?? p.down;')
    expect(presetsSource).toContain(
      'export const DARK_OVERRIDES: TvOverrides = buildOverrides(DARK_PALETTE);',
    )
  })

  it('keeps the light preset isolated and makes CN reversal explicitly opt-in', () => {
    expect(stringProperties(objectBodyAfter('export const LIGHT_PALETTE'))).toEqual({
      background: '#ffffff',
      grid: '#e6e9ef',
      text: '#4a5568',
      up: '#089981',
      down: '#f23645',
    })
    expect(objectBodyAfter('export const CN_DARK_OVERRIDES')).toContain('up: DARK_PALETTE.down')
    expect(objectBodyAfter('export const CN_DARK_OVERRIDES')).toContain('down: DARK_PALETTE.up')
  })
})
