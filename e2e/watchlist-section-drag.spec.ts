// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './support'

// 分组标题行能拖：单独挪到落点那一行前面，标题行周围的品种换了分组（照 OpenTrader 的拖动，2026-11-11 读 watchlist/drag.ts）。
// 断言的是用户看得见的：标题行与品种行在表里从上到下的先后。

const SIMS = ['SIM1USDT-PERP.SIM', 'SIM2USDT-PERP.SIM', 'SIM3USDT.SIM', 'SIM4USDT.SIM']
const lists = [
  {
    id: 'w-main',
    name: '主力',
    sort: null,
    items: [
      { type: 'symbol', ref: SIMS[0] },
      { type: 'section', id: 's1', name: '甲组', collapsed: false },
      { type: 'symbol', ref: SIMS[1] },
      { type: 'symbol', ref: SIMS[2] },
      { type: 'section', id: 's2', name: '乙组', collapsed: false },
      { type: 'symbol', ref: SIMS[3] },
    ],
  },
]
const order = (page: Page) =>
  page
    .locator('.kc-wl-row, .kc-wl-section')
    .evaluateAll((items) =>
      items.map((item) =>
        item.classList.contains('kc-wl-section')
          ? `[${item.querySelector('b')?.textContent}]`
          : (item as HTMLElement).dataset.ref!.slice(0, 4),
      ),
    )

test('watchlist-section-drag 拖分组标题：落在品种上半挪到它前面，落在别的标题上半挪到它前面', async ({ page }) => {
  await openPanel(page, {
    kind: 'watchlist',
    symbol: null,
    group: 'A',
    watchlists: lists,
    height: 420,
    settings: { layout: 'table' },
  })
  await expect(page.locator('.kc-wl-row')).toHaveCount(4)
  expect(await order(page)).toEqual(['SIM1', '[甲组]', 'SIM2', 'SIM3', '[乙组]', 'SIM4'])
  const header = page.locator('.kc-wl-section').filter({ hasText: '甲组' })
  await expect(header).toHaveAttribute('draggable', 'true')
  // 甲组标题拖到第一行上半：标题行到最上面，原来在它上面的 SIM1 现在归它。
  await header.dragTo(page.locator('.kc-wl-row[data-ref="' + SIMS[0] + '"]'), { targetPosition: { x: 20, y: 2 } })
  expect(await order(page)).toEqual(['[甲组]', 'SIM1', 'SIM2', 'SIM3', '[乙组]', 'SIM4'])
  // 乙组标题拖到甲组标题上半：两个标题调了先后，SIM 们留在原处。
  await page
    .locator('.kc-wl-section')
    .filter({ hasText: '乙组' })
    .dragTo(page.locator('.kc-wl-section').filter({ hasText: '甲组' }), { targetPosition: { x: 20, y: 2 } })
  expect(await order(page)).toEqual(['[乙组]', '[甲组]', 'SIM1', 'SIM2', 'SIM3', 'SIM4'])
})
