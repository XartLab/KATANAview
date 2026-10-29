// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { APP_ORIGIN } from './local-service-support'
import { openApp } from './enter-app'

// 品种笔记（#703，对齐表 TradingView 8.11）在完整界面里：默认工作区的自选里放一个品种，右键「笔记…」写一段，
// 行上出现笔记标记；刷新页面后再打开，还是那段字（存在个人偏好里，跟账户走）。
// 默认工作区里自选是图表同一格后面的页签（#492），先点到前台。
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1280, height: 800 } })

const PREFS_KEY = 'katana.console.prefs.v1'
const SIM1 = 'SIM1USDT.P@sim'

test.beforeEach(async ({ context }) => {
  await context.addInitScript(
    ([key, raw]) => {
      if (location.protocol === 'http:' && localStorage.getItem(key) === null) localStorage.setItem(key, raw)
    },
    [
      PREFS_KEY,
      JSON.stringify({ watchlists: [{ id: 'w-1', name: '自选', items: [{ type: 'symbol', ref: SIM1 }], sort: null }] }),
    ] as const,
  )
})

const row = (page: Page) => page.locator(`.kc-wl-row[data-ref="${SIM1}"]`)
const showWatchlist = (page: Page) => page.getByRole('tab', { name: /^自选/ }).click()

async function openNote(page: Page) {
  await row(page).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '笔记…' }).click()
  return page.getByRole('dialog', { name: `笔记 · ${SIM1}` })
}

test('watchlist-symbol-note', async ({ page }) => {
  await openApp(page)
  await showWatchlist(page)
  await expect(row(page)).toBeVisible()
  await expect(row(page).locator('.kc-wl-note')).toHaveCount(0)
  const dialog = await openNote(page)
  await dialog.getByRole('textbox', { name: '笔记内容' }).fill('等回踩 96000 再加')
  await dialog.getByRole('button', { name: '存' }).click()
  await expect(dialog).toBeHidden()
  await expect(row(page).locator('.kc-wl-note')).toBeVisible()

  await page.reload()
  await showWatchlist(page)
  await expect(row(page).locator('.kc-wl-note')).toBeVisible()
  const again = await openNote(page)
  await expect(again.getByRole('textbox', { name: '笔记内容' })).toHaveValue('等回踩 96000 再加')
})
