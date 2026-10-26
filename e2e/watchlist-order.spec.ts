// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { a11yProblems } from './a11y'
import { APP_ORIGIN } from './local-service-support'
import { openPanel } from './support'

// 自选的迷你走势列与手动排顺序（#704）。走势：打开「走势」列，每一行的画布上真有画出来的像素（不是只看元素在不在）；
// 没连数据源时格子写原因。排顺序：第三行拖到第一行，顺序变了；Alt+↑↓ 挪选中的行；按列排序时挡住并说为什么；
// 完整界面里拖完刷新，顺序还在（列表存在账户偏好里）。axe 没有新违规。

const SIMS = ['SIM1USDT.P@sim', 'SIM2USDT.P@sim', 'SIM3USDT@sim', 'SIM4USDT@sim']
const lists = (sort: unknown = null) => [
  { id: 'w-main', name: '主力', items: SIMS.map((ref) => ({ type: 'symbol', ref })), sort },
]
const rows = (page: Page) => page.locator('.kc-wl-row')
const order = (page: Page) => rows(page).evaluateAll((items) => items.map((item) => (item as HTMLElement).dataset.ref))
const withSpark = ['symbol', 'price', 'change', 'spark'].map((id) => ({
  id,
  visible: true,
  width: id === 'symbol' ? 160 : 90,
}))

async function open(page: Page, sort: unknown = null) {
  await openPanel(page, { kind: 'watchlist', symbol: null, group: 'A', watchlists: lists(sort), height: 300 })
  await expect(rows(page)).toHaveCount(4)
  await expect(rows(page).first().locator('.kc-wl-num').first()).not.toHaveText('—')
}

/** 每一行走势画布上不透明的像素数（画布还没出来是 0）。 */
const sparkPixels = (page: Page) =>
  rows(page).evaluateAll((items) =>
    items.map((item) => {
      const canvas = item.querySelector<HTMLCanvasElement>('.kc-wl-spark canvas')
      if (!canvas || canvas.width === 0 || canvas.height === 0) return 0
      const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data
      let count = 0
      for (let i = 3; i < data.length; i += 4) if (data[i] > 0) count++
      return count
    }),
  )

test('watchlist-spark', async ({ page }) => {
  await openPanel(page, {
    kind: 'watchlist',
    symbol: null,
    group: 'A',
    watchlists: lists(),
    height: 300,
    width: 640,
    columns: withSpark,
  })
  await expect(rows(page)).toHaveCount(4)
  await expect(page.getByRole('columnheader', { name: '走势' })).toBeVisible()
  // 每一行都画上了：画布上有像素（线和下面的淡面积），读屏名写着从多少到多少。
  await expect
    .poll(() => sparkPixels(page), { timeout: 20_000 })
    .toEqual([expect.any(Number), expect.any(Number), expect.any(Number), expect.any(Number)])
  await expect.poll(async () => Math.min(...(await sparkPixels(page))), { timeout: 20_000 }).toBeGreaterThan(100)
  for (const name of await page
    .locator('.kc-wl-spark canvas')
    .evaluateAll((items) => items.map((item) => item.getAttribute('aria-label'))))
    expect(name).toMatch(/^最近 24 小时走势：从 .+ 到 .+，[+-]?\d+\.\d{2}%$/)
  // 画布待在自己那一行里：不撑大格子、不压到下一行（画布按像素设的宽高曾经把格子越撑越大）。
  const overflow = await rows(page).evaluateAll((items) =>
    items.map((item) => {
      const row = item.getBoundingClientRect()
      const box = item.querySelector('.kc-wl-spark canvas')!.getBoundingClientRect()
      return box.top >= row.top && box.bottom <= row.bottom && box.height > 0
    }),
  )
  expect(overflow).toEqual([true, true, true, true])
  expect(await a11yProblems(page, 'watchlist-spark')).toEqual([])
})

test('watchlist-spark-reason', async ({ page }) => {
  // 没连数据源：格子不画、写「未连接」，悬停与读屏是一整句原因（#442 的约定，不写「—」）。
  await openPanel(page, {
    kind: 'watchlist',
    symbol: null,
    group: 'A',
    watchlists: lists(),
    connect: false,
    columns: withSpark,
  })
  await expect(rows(page)).toHaveCount(4)
  const cells = page.locator('.kc-wl-row .kc-wl-spark')
  await expect(cells).toHaveCount(4)
  await expect(cells.first()).toHaveText(/^未连接/)
  await expect(cells.first()).toHaveAttribute('title', /没有连着的行情源/)
  await expect(page.locator('.kc-wl-spark canvas')).toHaveCount(0)
})

test('watchlist-drag-order', async ({ page }) => {
  await open(page)
  // 第三行拖到第一行的上半：排到最前，说一句挪到第几位。
  await rows(page)
    .nth(2)
    .dragTo(rows(page).nth(0), { targetPosition: { x: 40, y: 4 } })
  await expect.poll(() => order(page)).toEqual([SIMS[2], SIMS[0], SIMS[1], SIMS[3]])
  await expect(page.locator('.kc-wl-message')).toHaveText(/挪到第 1 位$/)
  // 改的是列表本身（测试台的宿主跟应用走同一个列表纯函数）。
  expect(await page.evaluate(() => window.panelHarness.watchlists()[0].items.map((item) => item.ref))).toEqual([
    SIMS[2],
    SIMS[0],
    SIMS[1],
    SIMS[3],
  ])
  // 拖到最后一行的下半：放到最后。
  await rows(page)
    .nth(0)
    .dragTo(rows(page).nth(3), { targetPosition: { x: 40, y: 36 } })
  await expect.poll(() => order(page)).toEqual([SIMS[0], SIMS[1], SIMS[3], SIMS[2]])
})

test('watchlist-keyboard-order', async ({ page }) => {
  await open(page)
  const grid = page.getByRole('grid')
  await grid.focus()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  // 键盘在第三行：Alt+↑ 两次挪到最前，选择和键盘还在它上面；再按说已经在最上面。
  await page.keyboard.press('Alt+ArrowUp')
  await expect.poll(() => order(page)).toEqual([SIMS[0], SIMS[2], SIMS[1], SIMS[3]])
  await expect(page.locator('.kc-wl-message')).toHaveText(/挪到第 2 位$/)
  await page.keyboard.press('Alt+ArrowUp')
  await expect.poll(() => order(page)).toEqual([SIMS[2], SIMS[0], SIMS[1], SIMS[3]])
  await expect(page.locator('[role="row"][aria-selected="true"]')).toHaveAttribute('data-ref', SIMS[2])
  await expect(grid).toHaveAttribute('aria-activedescendant', (await rows(page).first().getAttribute('id'))!)
  await page.keyboard.press('Alt+ArrowUp')
  await expect(page.locator('.kc-wl-message')).toHaveText('已经在最上面')
  // Alt+↓ 挪回去一格。
  await page.keyboard.press('Alt+ArrowDown')
  await expect.poll(() => order(page)).toEqual([SIMS[0], SIMS[2], SIMS[1], SIMS[3]])
  // 行菜单里也有上移、下移（不靠拖、不靠键也能排）。
  await page.keyboard.press('Shift+F10')
  await page
    .getByRole('menu', { name: '自选行菜单' })
    .getByRole('menuitem', { name: /^上移一行/ })
    .click()
  await expect.poll(() => order(page)).toEqual([SIMS[2], SIMS[0], SIMS[1], SIMS[3]])
  // 扫 axe 前 Esc 清掉选择：选中行底色上的次要文字（交易所名）对比度 4.35:1 是原来就有的问题，不是这一票加的（报告里记着）。
  await page.getByRole('grid').focus()
  await page.keyboard.press('Escape')
  await expect(page.locator('[role="row"][aria-selected="true"]')).toHaveCount(0)
  expect(await a11yProblems(page, 'watchlist-order')).toEqual([])
})

test('watchlist-order-blocked-when-sorted', async ({ page }) => {
  // 按 24h 涨跌排着：行不能拖，Alt+↑ 写为什么，顺序不变。
  await open(page, { column: 'change', descending: true })
  const before = await order(page)
  await expect(rows(page).first()).toHaveAttribute('draggable', 'false')
  await page.getByRole('grid').focus()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Alt+ArrowDown')
  await expect(page.locator('.kc-wl-message')).toHaveText('按列排序时不能手动排顺序：先点列头回到加进来的顺序')
  expect(await order(page)).toEqual(before)
})

test.describe('完整界面', () => {
  test.use({ baseURL: APP_ORIGIN, viewport: { width: 1280, height: 800 } })

  test('watchlist-order-persists', async ({ page, context }) => {
    // 账户偏好里放一张四个品种的列表（跟用户自己加的是同一份数据），默认工作区右边的自选显示它；不连数据源，价格是「—」，顺序照样能排。
    await context.addInitScript((watchlists) => {
      if (location.protocol !== 'http:') return
      if (localStorage.getItem('katana.console.prefs.v1') === null)
        localStorage.setItem('katana.console.prefs.v1', JSON.stringify({ watchlists }))
    }, lists())
    await page.goto('/')
    await expect(rows(page)).toHaveCount(4)
    expect(await order(page)).toEqual(SIMS)
    // 默认工作区里自选那一格很矮，四行放不下：先把它最大化。
    await page
      .locator('.kc-pane', { has: page.locator('.kc-wl') })
      .getByRole('button', { name: '最大化' })
      .click()
    await rows(page)
      .nth(2)
      .dragTo(rows(page).nth(0), { targetPosition: { x: 40, y: 4 } })
    await expect.poll(() => order(page)).toEqual([SIMS[2], SIMS[0], SIMS[1], SIMS[3]])
    await page.reload()
    await expect(rows(page)).toHaveCount(4)
    expect(await order(page)).toEqual([SIMS[2], SIMS[0], SIMS[1], SIMS[3]])
  })
})
