// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { FIXED_TIME, openPanel, setTime } from './support'

// 跑马灯（#707）：一个放了三个模拟品种的自选列表。条上能看到这三个代码与价格；把时间往后拨，价格跟着变；
// 点一个品种，同一联动组的图换到它；条在滚（指针移开时轨道的位移在变），指针停在条上时停住；没有连接时是空态。

const SIMS = ['SIM1USDT-PERP.SIM', 'SIM2USDT-PERP.SIM', 'SIM3USDT.SIM']
const lists = [{ id: 'w-main', name: '主力', items: SIMS.map((ref) => ({ type: 'symbol', ref })), sort: null }]

/** 第一份列表（真的那份，读屏能读到）里的品种。 */
const items = (page: Page) => page.locator('#pane .kc-ticker-group:not([aria-hidden]) .kc-ticker-item')
const shift = (page: Page) =>
  page
    .locator('#pane .kc-ticker-track')
    .evaluate((track) => new DOMMatrixReadOnly(getComputedStyle(track).transform).m41)

async function open(page: Page) {
  await openPanel(page, {
    kind: 'tickerTape',
    symbol: null,
    group: 'A',
    watchlists: lists,
    settings: { list: 'w-main' },
    width: 900,
    height: 48,
    peer: { kind: 'chart', symbol: SIMS[0], group: 'A' },
  })
  await expect(items(page)).toHaveCount(3)
}

test('ticker-tape-shows-list-and-updates', async ({ page }) => {
  await open(page)
  await expect(items(page).locator('.kc-ticker-code')).toHaveText(['SIM1USDT.P', 'SIM2USDT.P', 'SIM3USDT'])
  const price = items(page).first().locator('.kc-ticker-price')
  await expect(price).not.toHaveText('—')
  const before = await price.textContent()
  // 把时间往后拨，等下一次推送：价格变了。
  await setTime(page, FIXED_TIME + 60_000)
  await expect(price).not.toHaveText(before!, { timeout: 10_000 })
  await expect(items(page).first().locator('.kc-ticker-change')).toHaveText(/^[+-]?\d+\.\d{2}%$/)
})

test('ticker-tape-scrolls-and-pauses', async ({ page }) => {
  await open(page)
  await page.mouse.move(0, 400)
  const start = await shift(page)
  await expect.poll(() => shift(page), { timeout: 5_000 }).toBeLessThan(start - 5)
  // 一圈左移一份列表的宽度、时长只看品种数（三个品种、默认档一个四秒）：接了几份都一样，拖宽拖窄不跳。
  const loop = await page.locator('#pane .kc-ticker-track').evaluate((track) => {
    const style = getComputedStyle(track)
    return { shift: style.getPropertyValue('--kc-ticker-shift'), duration: style.animationDuration }
  })
  const group = await page
    .locator('#pane .kc-ticker-group')
    .first()
    .evaluate((node) => node.getBoundingClientRect().width)
  expect(loop).toEqual({ shift: `${group}px`, duration: '12s' })
  // 指针停在条上：停住。
  await page.locator('#pane .kc-ticker').hover()
  const paused = await shift(page)
  // browser-practice-allow fixed-wait: 证明指针停在条上 500 ms 里位置不动（负向断言），没有「没发生」的状态可等
  await page.waitForTimeout(500)
  expect(await shift(page)).toBe(paused)
})

test('ticker-tape-click-links-chart', async ({ page }) => {
  await open(page)
  const chart = page.locator('#pane2')
  await expect(chart).toContainText('SIM1USDT.P')
  await expect(chart).not.toContainText('SIM3USDT')
  // 先把指针放到条上（停住），再点第三个品种：同组的图换过去。
  await page.locator('#pane .kc-ticker').hover()
  await items(page).nth(2).click()
  await expect(chart).toContainText('SIM3USDT')
  await expect(chart).not.toContainText('SIM1USDT.P')
})

test('ticker-tape-empty-states', async ({ page }) => {
  await openPanel(page, {
    kind: 'tickerTape',
    symbol: null,
    watchlists: lists,
    connect: false,
    width: 600,
    height: 120,
  })
  await expect(page.getByRole('status')).toContainText('连上行情后显示跑马灯')
  await expect(page.locator('.kc-ticker-item')).toHaveCount(0)
})

test('ticker-tape-static-mode', async ({ page }) => {
  await openPanel(page, {
    kind: 'tickerTape',
    symbol: null,
    watchlists: lists,
    settings: { list: 'w-main', mode: 'static' },
    width: 900,
    height: 48,
  })
  await expect(items(page)).toHaveCount(3)
  // 固定：只有一份，不滚。
  await expect(page.locator('#pane .kc-ticker-group')).toHaveCount(1)
  await page.mouse.move(0, 400)
  const start = await shift(page)
  // browser-practice-allow fixed-wait: 证明固定的那条 500 ms 里不滚（负向断言），没有「没发生」的状态可等
  await page.waitForTimeout(500)
  expect(await shift(page)).toBe(start)
})
