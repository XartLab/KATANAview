// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { initialWorkspaceState } from '../../workspace/model'
import { tabLabels, workspaceAsset } from './workspace-strip'

function desk(name: string, symbol: string | null) {
  const item = initialWorkspaceState().workspaces[0]
  item.layout.panes[0].widgets[0].symbol = symbol
  return { ...item, name }
}

it('重名优先显示主图品种，同品种加组内序号，不改原名', () => {
  const items = [
    desk('交易', 'SOLUSDT-PERP.OKX'),
    desk('交易', 'BTCUSDT-PERP.OKX'),
    desk('交易', 'SOLUSDT-PERP.OKX'),
    desk('伦敦', 'BTCUSDT-PERP.OKX'),
  ]
  expect(tabLabels(items, (item) => item.name)).toEqual([
    '1 · SOLUSDT.P · 交易',
    'BTCUSDT.P · 交易',
    '2 · SOLUSDT.P · 交易',
    '伦敦',
  ])
  expect(items[0].name).toBe('交易')
})

it('相同品种和用途只加序号，让窄标签露出工作区名', () => {
  const items = [desk('盘口盯盘', 'BTCUSDT-PERP.OKX'), desk('盘口盯盘', 'BTCUSDT-PERP.OKX')]
  expect(tabLabels(items, (item) => item.name)).toEqual(['1 · 盘口盯盘', '2 · 盘口盯盘'])
})

it('空工作区重名也能分清', () => {
  expect(tabLabels([desk('空白', null), desk('空白', null)], (item) => item.name)).toEqual(['1 · 空白', '2 · 空白'])
})

it('标签图标以目录为准，目录未就绪时也能认出现货和永续，不猜股票', () => {
  expect(workspaceAsset('ETHUSDT.OKX')).toBe('ETH')
  expect(workspaceAsset('BTCUSDT-PERP.OKX')).toBe('BTC')
  expect(workspaceAsset('BTCUSDT-PERP.OKX', 'XBT')).toBe('XBT')
  expect(workspaceAsset('600519.XSHG')).toBeNull()
})
