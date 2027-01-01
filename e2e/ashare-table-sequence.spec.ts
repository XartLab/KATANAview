// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'
import { openApp } from './enter-app'
import { laneClient, type Lane } from './lanes'
import { APP_ORIGIN, SERVICE_URL } from './local-service-support'
import { newFromTemplate } from './new-from-template'

// 看板里的 A 股表接上品种详情的上一只 / 下一只（#2843，对齐表 TSP W16）：整个应用连测试车道的模拟 A 股数据（2026-09-30 周三收盘后）。
// 走用户的路：新建 › 从模板新建 › 寻龙看盘（左边看板，右边图表与品种详情，同在联动组 A）；点连板梯队（按板数分组的涨停表）的一行，
// 焦点放到详情里按 ]：换到梯队屏幕上的下一行，梯队里那一行标成打开着的；再点另一张表（最强题材的池子明细）里
// 同一只票，键盘跟随最近选择的表（最近点过的那张优先）。
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1600, height: 900 } })

const EVENING = Date.parse('2026-09-30T20:00:00+08:00')
const lanes = laneClient(SERVICE_URL, process.env.KATANA_TEST_ADMIN_TOKEN ?? '')
let lane: Lane | null = null

test.afterEach(async () => {
  if (lane) await lanes.remove(lane).catch(() => {})
  lane = null
})

async function openBoard(page: Page) {
  lane = await lanes.create(EVENING)
  await page.addInitScript((endpoint) => {
    Object.assign(window, {
      katanaDesktop: {
        service: () => Promise.resolve(endpoint),
        onServiceChanged: () => () => {},
        setAppearance: () => {},
      },
    })
  }, lane.endpoint)
  await page.clock.setFixedTime(EVENING)
  await openApp(page)
  await page.getByRole('button', { name: '连接模拟行情' }).click()
  await newFromTemplate(page, '寻龙看盘')
}

const tile = (page: Page, name: string) => page.locator(`.kc-board .kc-board-tile[aria-label="${name}"]`)
/** 一张表此刻从上到下的品种：能联动的行的读屏名是「在联动组里换到 <代码>」，去掉重复（同一只只算第一次）。 */
const shown = async (table: Locator) => {
  const labels = await table
    .locator('.k-grid-row[aria-label]')
    .evaluateAll((rows) =>
      rows
        .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)
        .map((row) => row.getAttribute('aria-label') ?? ''),
    )
  return [...new Set(labels.map((label) => label.replace(/^在联动组里换到 /, '')))]
}
const opened = (table: Locator) => table.locator('.k-grid-row.is-opened')
/** 点这一行的名称格：行中间有板块标这类自己能点的格（联动板块），点它不是点这一行。 */
const row = (table: Locator, symbol: string) =>
  table.locator(`.k-grid-row[aria-label="在联动组里换到 ${symbol}"]`).first().locator('[data-col]').first()

test('看板里的涨停表：点一行，详情按 ] 换到表里的下一只，不显示翻页栏；另一张表点过就跟它走（#2843）', async ({
  page,
}) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await openBoard(page)
  const ladder = tile(page, '连板梯队')
  const details = page.getByRole('region', { name: /^品种详情/ })
  const nav = details.getByRole('navigation', { name: /里切换品种$/ })
  const head = details.locator('.k-syminfo-symbol')

  await test.step('1. 点连板梯队的第一行：详情是它，没有翻页栏', async () => {
    await expect(ladder.locator('.k-grid-row[aria-label]').nth(2)).toBeVisible({ timeout: 30_000 })
    const order = await shown(ladder)
    expect(order.length).toBeGreaterThan(2)
    await row(ladder, order[0]).click()
    await expect(nav).toHaveCount(0)
    await expect(opened(ladder)).toHaveAttribute('aria-label', `在联动组里换到 ${order[0]}`)
  })

  await test.step('2. 焦点在详情里按 ]：换到梯队屏幕上的下一行，品种变了，梯队里那一行标成打开着的；按 [ 回来', async () => {
    const order = await shown(ladder)
    const before = await head.textContent()
    await details.locator('.kc-sd-frame').focus()
    await page.keyboard.press(']')
    await expect(nav).toHaveCount(0)
    await expect(head).not.toHaveText(before ?? '')
    await expect(opened(ladder)).toHaveAttribute('aria-label', `在联动组里换到 ${order[1]}`)
    await page.keyboard.press('[')
    await expect(nav).toHaveCount(0)
    await expect(head).toHaveText(before ?? '')
  })

  await test.step('3. 另一张表（最强题材的池子明细）里点同一只：键盘跟随最近选择的表', async () => {
    const pool = tile(page, '最强题材')
    const order = await shown(ladder)
    const poolOrder = await shown(pool)
    expect(poolOrder.length).toBeGreaterThan(1)
    const both = poolOrder.find((symbol) => order.includes(symbol))
    expect(both).toBeDefined()
    await row(pool, both!).click()
    await expect(nav).toHaveCount(0)
    const at = poolOrder.indexOf(both!)
    const forward = at < poolOrder.length - 1
    await details.locator('.kc-sd-frame').focus()
    await page.keyboard.press(forward ? ']' : '[')
    // 同一品种能同时出现在主归题材和其他题材里，所有打开行都必须指向这一只。
    const expected = poolOrder[at + (forward ? 1 : -1)]
    await expect
      .poll(() => opened(pool).evaluateAll((rows) => [...new Set(rows.map((row) => row.getAttribute('data-symbol')))]))
      .toEqual([expected])
  })
  expect(errors).toEqual([])
})
