import { describe, expect, it } from 'vitest'
import { generateHeatmap } from '@/lib/terminal-data'
import type { Quote } from '@/lib/market-data'
import { buildHeatmapGroups } from './heatmap'

const QUOTES: Quote[] = [
  { symbol: 'AAA', name: 'Alpha', market: 'NYSE', price: 110, prevClose: 100, open: 100, high: 112, low: 99, volume: 1_000 },
  { symbol: 'BBB', name: 'Beta', market: 'NASDAQ', price: 90, prevClose: 100, open: 100, high: 101, low: 88, volume: 2_000 },
]

describe('buildHeatmapGroups', () => {
  it('groups live leaves by the quote market and sizes by the selected snapshot metric', () => {
    const groups = buildHeatmapGroups(generateHeatmap(), QUOTES, true, 'volume', 'sector')
    expect(groups.map((group) => group.name)).toEqual(['NASDAQ', 'NYSE'])
    expect(groups[0].children[0]).toMatchObject({ symbol: 'BBB', value: 2_000, changePct: -10 })
  })

  it('does not claim an industry classification for the fixture or live snapshot', () => {
    expect(buildHeatmapGroups(generateHeatmap(), null, false, 'volume', 'industry')).toEqual([])
    expect(buildHeatmapGroups(generateHeatmap(), QUOTES, true, 'volume', 'industry')[0].name).toBe('行业分类不可用')
  })
})
