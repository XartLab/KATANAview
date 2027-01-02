// SPDX-License-Identifier: AGPL-3.0-only
// Fast pure-function unit tests for the ablation helpers and benchmark fixtures.
// Full browser/service/SIGKILL ablation runs live behind the manual `pnpm bench:ablation` CLI.

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vite-plus/test'
import { buildEmaIntents, depthImpactRate, type BookLevel } from './ablation-backtest.ts'
import { parseBenchArgs } from './ablation-cli.ts'
import { FAULT_SEEDS, mulberry32 } from './ablation-stability.ts'
import { buildUnsplitHtml, percentile, round } from './ablation-ui.ts'

const HERE = dirname(fileURLToPath(import.meta.url))
const DATA_DIR = join(HERE, 'ablation-data')

describe('ablation pure-function helpers', () => {
  it('buildEmaIntents alternates long/short directions without duplicate consecutive signals', () => {
    const bars = Array.from({ length: 80 }, (_, idx) => {
      const price = 50_000 + Math.sin(idx / 6) * 2_000
      return {
        time: 1_700_000_000_000 + idx * 3_600_000,
        open: price,
        high: price + 100,
        low: price - 100,
        close: price,
        volume: 1_000,
      }
    })
    const intents = buildEmaIntents(bars, 4, 12)
    expect(intents.length).toBeGreaterThan(2)
    for (let i = 1; i < intents.length; i++) {
      const prev = intents[i - 1]!
      const cur = intents[i]!
      expect(cur.bar).toBeGreaterThan(prev.bar)
      if (prev.kind === 'entry' && cur.kind === 'entry') {
        expect(cur.direction).not.toBe(prev.direction)
      }
    }
  })

  it('depthImpactRate increases monotonically with order size and is zero for zero quantity', () => {
    const book: BookLevel[] = [
      { side: 'ask', level: 1, price: 50_000, contracts: 100 },
      { side: 'ask', level: 2, price: 50_010, contracts: 100 },
      { side: 'ask', level: 3, price: 50_030, contracts: 100 },
    ]
    expect(depthImpactRate('buy', 0, 100_000_000, 100_000_000, book)).toBe(0)
    const small = depthImpactRate('buy', 0.5, 100_000_000, 100_000_000, book)
    const medium = depthImpactRate('buy', 2.0, 100_000_000, 100_000_000, book)
    const large = depthImpactRate('buy', 10.0, 100_000_000, 100_000_000, book)
    expect(small).toBe(0)
    expect(medium).toBeGreaterThan(small)
    expect(large).toBeGreaterThan(medium)
  })

  it('mulberry32 produces identical sequences for identical seeds and FAULT_SEEDS covers all 6 faults', () => {
    const a = mulberry32(20270101)
    const b = mulberry32(20270101)
    expect(Array.from({ length: 8 }, () => a())).toEqual(Array.from({ length: 8 }, () => b()))
    expect(Object.keys(FAULT_SEEDS).sort()).toEqual([
      'clock_jump',
      'disconnect',
      'duplicate',
      'out_of_order',
      'packet_drop',
      'service_kill',
    ])
  })

  it('buildUnsplitHtml injects lazy CSS/JS tags before </head> and percentile/round are deterministic', () => {
    const html = '<html><head><title>x</title></head><body></body></html>'
    const out = buildUnsplitHtml(html, ['assets/a.css'], ['assets/b.js'])
    expect(out).toContain('<link rel="stylesheet" href="./assets/a.css">')
    expect(out).toContain('<link rel="modulepreload" href="./assets/b.js">')
    expect(out).toContain("import('./assets/b.js')")
    expect(out.indexOf('assets/b.js')).toBeLessThan(out.indexOf('</head>'))
    expect(percentile([10, 20, 30, 40, 50], 0.5)).toBe(30)
    expect(round(1.23456, 2)).toBe(1.23)
  })

  it('parseBenchArgs validates --track and --out flags', () => {
    expect(parseBenchArgs(['--track=backtest']).track).toBe('backtest')
    expect(parseBenchArgs(['--track=ui']).track).toBe('ui')
    expect(() => parseBenchArgs(['--track=unknown'])).toThrow(/Unsupported --track/)
  })

  it('OKX BTC-USDT-SWAP benchmark CSV fixtures are present and strictly timestamp-ordered', () => {
    const barLines = readFileSync(join(DATA_DIR, 'btcusdt-swap-1h-bars.csv'), 'utf8').trim().split(/\r?\n/)
    const fundLines = readFileSync(join(DATA_DIR, 'btcusdt-swap-1h-funding.csv'), 'utf8').trim().split(/\r?\n/)
    const bookLines = readFileSync(join(DATA_DIR, 'btcusdt-swap-1h-book.csv'), 'utf8').trim().split(/\r?\n/)
    expect(barLines.length).toBe(2418)
    expect(fundLines.length).toBe(304)
    expect(bookLines.length).toBe(51)
    let prev = -1
    for (const line of barLines.slice(1)) {
      const ts = Number(line.split(',')[0])
      expect(ts).toBeGreaterThan(prev)
      prev = ts
    }
  })
})
