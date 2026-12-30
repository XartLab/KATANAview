// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vite-plus/test'
import { CUSTOM_PROVIDER } from '../../connections/connect/connection-list'
import { PAPER, ProviderMark } from './ProviderMark'

// 用户 2026-12-30 定：每一家都要有真图标，一个字母块都不许有。
it.each([
  'okx',
  'binance',
  'bybit',
  'qmt',
  'tdx-local',
  'alpaca',
  'bit',
  'ashare',
  'engine',
  'sim',
  CUSTOM_PROVIDER,
  PAPER,
])('%s 画的是图标，不是字母', (provider) => {
  const html = renderToStaticMarkup(<ProviderMark provider={provider} />)
  expect(html).toMatch(/<(svg|img)/)
  expect(html.replace(/<[^>]*>/g, '').trim()).toBe('')
})
