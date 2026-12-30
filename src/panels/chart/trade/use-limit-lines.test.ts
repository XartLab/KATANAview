// SPDX-License-Identifier: AGPL-3.0-only
import type { PriceLineInput } from '@katanaview/chart'
import type * as React from 'react'
import { loadSimDirectory } from '@katanaview/market/sim'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import type { ChartFeatureEnv } from '../feature-env'
import { useLimitLines } from './use-limit-lines'

const now = Date.parse('2026-10-08T10:30:00+08:00')
const { instruments, quotes } = loadSimDirectory({ now: () => now })
const stock = instruments.find((item) => item.ref.startsWith('60') && item.ref.endsWith('.XSHG'))!

vi.mock('react', async (original) => ({
  ...(await original<typeof React>()),
  useEffect: (effect: () => void) => effect(),
  useEffectEvent: (callback: unknown) => callback,
  useRef: (current: unknown) => ({ current }),
}))
vi.mock('@tanstack/react-store', () => ({ useSelector: () => [] }))
vi.mock('../../kit/host', () => ({ usePanelHost: () => ({}) }))
vi.mock('../../kit/symbol/resolve-symbol', () => ({ useResolvedSymbol: () => ({ state: 'ready', instrument: stock }) }))
vi.mock('../../../connections/sources/data-sources', () => ({ useLiveQuotes: () => quotes }))
vi.mock('../../../styles/appearance', () => ({ useThemeRevision: () => 0 }))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('涨跌停线和标签默认跟图表局部的红涨绿跌，指定颜色时按指定色画', () => {
  const element = {}
  vi.spyOn(Date, 'now').mockReturnValue(now)
  vi.stubGlobal('document', { documentElement: {} })
  vi.stubGlobal('getComputedStyle', (node: Element) => ({
    getPropertyValue: (name: string) => ((node === element) === (name === '--pnl-up-area') ? '#f00' : '#0f0'),
  }))
  const draw = (limitLinesColor?: string) => {
    const lines: PriceLineInput[] = []
    useLimitLines({
      api: { element, createPriceLine: (line: PriceLineInput) => lines.push(line) },
      ctx: { instance: { id: 'chart' }, settings: { limitLines: ['value', 'line'], limitLinesColor } },
      symbol: stock.ref,
      replay: false,
    } as unknown as ChartFeatureEnv)
    return lines.map(({ id, color }) => [id, color])
  }
  expect(draw()).toEqual([
    ['limit:up', '#f00'],
    ['limit:down', '#0f0'],
  ])
  expect(draw('#123456')).toEqual([
    ['limit:up', '#123456'],
    ['limit:down', '#123456'],
  ])
})
