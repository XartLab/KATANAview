// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { chartOptions } from './live-chart-options'
import { chartUpDown } from '../appearance/css-token'

afterEach(() => vi.unstubAllGlobals())

it('图表画布从图表所在区域读取涨跌色，保留自选柱色', () => {
  const chart = {} as HTMLElement
  vi.stubGlobal('document', { documentElement: {} })
  vi.stubGlobal('getComputedStyle', (element: Element) => ({
    getPropertyValue: (name: string) => {
      if (name === '--pnl-up-area') return element === chart ? '#ff0000' : '#00ff00'
      if (name === '--pnl-down-area') return element === chart ? '#00ff00' : '#ff0000'
      return ''
    },
  }))
  const colors = (settings = {}) => chartOptions(settings, null, false, '', '', 'local', true, false, chart).colors
  expect(colors()).toMatchObject({ up: '#ff0000', down: '#00ff00', upWick: '#ff0000', downBorder: '#00ff00' })
  expect(colors({ upBody: '#123456' })?.up).toBe('#123456')
})

it('自动配色只对沪深京品种使用红涨绿跌，手选配色沿用全局', () => {
  for (const symbol of ['000001.XSHG', '000001.XSHE', '920992.BJSE']) {
    expect(chartUpDown(symbol, 'auto')).toBe('cn')
    expect(chartUpDown(symbol, 'intl')).toBeUndefined()
  }
  expect(chartUpDown('BTCUSDT-PERP.OKX', 'auto')).toBeUndefined()
})
