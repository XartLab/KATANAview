// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { parseWindowAppearance } from '../packages/desktop/src/window-appearance'
import { openPanel } from './support'

// 扩展配色允许 #fff、rgb()、oklch()、颜色名（ADR 0055）：按通道算对比度的热力图与只收 #rrggbb 的桌面外壳，换种写法结果要一样（#2734）。

const EVENING = Date.parse('2026-09-30T20:00:00+08:00')

test('扩展配色换一种颜色写法：热力图铺的底色不变，外壳收到的底色主进程认', async ({ page }) => {
  await openPanel(page, { kind: 'inbox', symbol: null, width: 400, height: 300, time: EVENING })
  const probe = (tokens: Record<string, string>) =>
    page.evaluate((value) => window.panelHarness.probePalette(value), tokens)
  const hex = await probe({ 'kc-surface': '#ffffff', 'lcd-fg': '#ede6d6', 'lcd-bg': '#1e1d19' })
  const other = await probe({ 'kc-surface': '#fff', 'lcd-fg': 'rgb(237 230 214)', 'lcd-bg': 'rgb(30, 29, 25)' })
  expect({ background: other.background, grid: other.grid }).toEqual({ background: hex.background, grid: hex.grid })
  for (const surface of ['#fff', 'rgb(255 255 255)', 'white', 'oklch(1 0 0)']) {
    const { sent } = await probe({ 'kc-surface': surface })
    expect(parseWindowAppearance(sent), surface).toEqual({ scheme: 'light', background: '#ffffff' })
  }
})
