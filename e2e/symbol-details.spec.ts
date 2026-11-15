// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'
import { openPanel, setTime } from './support'

// 品种详情（#1730）：自选下方的行情摘要。联动组 A 里放一个自选（#pane2）和一个详情（#pane）。
// 断言用户看到的：算出来的文字、颜色、非零的尺寸；在自选里点另一个品种，详情的内容跟着变；A 股拨时间出「开盘」「午休」；没选品种、没连行情出空态。
// 价与涨跌跟自选同一行比（同一份实时 24 小时行情）；绩效格与成交量条由模拟市场的日 K 算，值不在这里写死（模型的口径在 symbol-details-model.test.ts）。

const SIMS = ['SIM1USDT-PERP.SIM', 'SIM2USDT-PERP.SIM', 'SIM3USDT.SIM']
const lists = [{ id: 'w-main', name: '主力', items: SIMS.map((ref) => ({ type: 'symbol', ref })), sort: null }]
const ASHARE = '605990.XSHG'
const bj = (clock: string) => Date.parse(`2026-10-08T${clock}:00+08:00`)

const details = (page: Page) => page.locator('#pane .kc-sd')
const row = (page: Page, ref: string) => page.locator(`#pane2 .kc-wl-row[data-ref="${ref}"]`)

async function openDetails(page: Page, symbol: string | null = SIMS[0], time?: number) {
  await openPanel(page, {
    kind: 'symbolDetails',
    symbol,
    group: 'A',
    watchlists: lists,
    width: 340,
    height: 560,
    ...(time === undefined ? {} : { time }),
    peer: { kind: 'watchlist', symbol, group: 'A' },
  })
}

/** 一个 CSS 颜色变量算出来的 rgb（涨跌色走 token，断言跟着 token 变，不写死色值）。 */
const token = (page: Page, name: string) =>
  page.evaluate((variable) => {
    const probe = document.createElement('i')
    probe.style.color = `var(${variable})`
    document.body.append(probe)
    const color = getComputedStyle(probe).color
    probe.remove()
    return color
  }, name)

const colorOf = (locator: Locator) => locator.evaluate((element) => getComputedStyle(element).color)

async function visibleBox(locator: Locator) {
  await expect(locator).toBeVisible()
  const box = await locator.boundingBox()
  expect(box).not.toBeNull()
  expect(box!.width).toBeGreaterThan(0)
  expect(box!.height).toBeGreaterThan(0)
  return box!
}

test('symbol-details-shows-summary', async ({ page }) => {
  await openDetails(page)
  const panel = details(page)
  // 品种头：代码、名字、交易所、类型。
  await expect(panel.locator('.kc-sd-code b')).toHaveText('SIM1USDT.P')
  await visibleBox(panel.locator('.kc-sd-venue'))
  await expect(panel.locator('.kc-sd-type')).toHaveText('永续')

  // 现价与涨跌跟自选同一行一致，涨跌色按正负走 token。
  const listed = row(page, SIMS[0]).locator('.kc-wl-num')
  await expect(listed.first()).not.toHaveText('—')
  await expect(panel.getByTestId('sd-price')).toHaveText(await listed.first().innerText())
  await expect(panel.getByTestId('sd-percent')).toHaveText(await listed.nth(1).innerText())
  const percent = (await panel.getByTestId('sd-percent').innerText()).trim()
  expect(percent).toMatch(/^[+-]?\d+\.\d{2}%$/)
  const change = await panel.getByTestId('sd-change').innerText()
  expect(change).toMatch(/^[+-]?[\d,]+\.\d+$/)
  // 涨跌额与涨跌幅同号。
  expect(Math.sign(parseFloat(change.replace(/,/g, '')))).toBe(Math.sign(parseFloat(percent)))
  const expectedTone = parseFloat(percent) >= 0 ? '--pnl-up' : '--pnl-down'
  expect(await colorOf(panel.getByTestId('sd-percent'))).toBe(await token(page, expectedTone))
  expect(await colorOf(panel.getByTestId('sd-change'))).toBe(await token(page, expectedTone))
  await visibleBox(panel.getByTestId('sd-price'))

  // 市场状态：加密 24 小时恒开；模拟源没声明延迟，不写「延迟」。
  const market = panel.locator('.kc-sd-market')
  await expect(market).toHaveText('开盘')
  await expect(market).toHaveAttribute('data-market-status', 'open')
  expect(await colorOf(market)).toBe(await token(page, '--signal-green'))
  await expect(panel.locator('.kc-sd-delay')).toHaveCount(0)

  // 成交量横条：有量、有均量，填充与均量刻度都在条内，较大的那个顶满。
  await expect(panel.getByTestId('sd-volume')).toHaveText(/^[\d.]+[KMB]?$/)
  await expect(panel.getByTestId('sd-average')).toHaveText(/^30 日均量 [\d.]+[KMB]?$/)
  const track = await visibleBox(panel.getByTestId('sd-volume-bar'))
  const fill = await visibleBox(panel.locator('.kc-sd-fill'))
  const mark = await visibleBox(panel.locator('.kc-sd-mark'))
  expect(fill.width).toBeLessThanOrEqual(track.width + 0.5)
  expect(mark.x).toBeGreaterThanOrEqual(track.x - 1.5)
  expect(mark.x + mark.width).toBeLessThanOrEqual(track.x + track.width + 1.5)
  expect(Math.max(fill.width / track.width, (mark.x + mark.width / 2 - track.x) / track.width)).toBeGreaterThan(0.97)

  // 新闻与关键统计没有数据源：写「未实装」，不画假数据。
  await expect(panel.getByRole('region', { name: '新闻' })).toContainText('未实装')
  await expect(panel.getByRole('region', { name: '关键统计' })).toContainText('未实装')

  // 绩效：六格由短到长，每格有值、涨跌着色。
  const cells = panel.locator('.kc-sd-cell')
  await expect(cells).toHaveCount(6)
  await expect(cells.locator('.kc-sd-cell-name')).toHaveText(['1 周', '1 个月', '3 个月', '6 个月', '今年以来', '1 年'])
  for (const cell of await cells.all()) {
    const value = cell.locator('.kc-sd-cell-value')
    await expect(value).toHaveText(/^[+-]?\d+\.\d{2}%$/)
    await visibleBox(cell)
    const tone = parseFloat(await value.innerText()) >= 0 ? '--pnl-up' : '--pnl-down'
    expect(await colorOf(value)).toBe(await token(page, tone))
  }
})

test('symbol-details-follows-the-link-group', async ({ page }) => {
  await openDetails(page)
  const panel = details(page)
  await expect(panel.locator('.kc-sd-code b')).toHaveText('SIM1USDT.P')
  const first = await panel.getByTestId('sd-price').innerText()
  const firstPerf = await panel.locator('.kc-sd-cell-value').allInnerTexts()

  // 在自选里点另一个品种：详情换成它的内容，价格跟自选那一行一致。
  await row(page, SIMS[2]).click()
  await expect(panel.locator('.kc-sd-code b')).toHaveText('SIM3USDT')
  await expect(panel.locator('.kc-sd-type')).toHaveText('现货')
  const listed = row(page, SIMS[2]).locator('.kc-wl-num').first()
  await expect(panel.getByTestId('sd-price')).toHaveText(await listed.innerText())
  await expect.poll(() => panel.getByTestId('sd-price').innerText()).not.toBe(first)
  await expect.poll(() => panel.locator('.kc-sd-cell-value').allInnerTexts()).not.toEqual(firstPerf)
  await expect(panel.locator('.kc-sd-cell-value')).toHaveCount(6)
})

test('symbol-details-ashare-market-status', async ({ page }) => {
  await openDetails(page, ASHARE, bj('10:00'))
  const market = details(page).locator('.kc-sd-market')
  await expect(market).toHaveText('开盘', { timeout: 10_000 })
  await expect(market).toHaveAttribute('data-market-status', 'open')
  const open = await colorOf(market)

  // 拨到午休：字跟着变，颜色换成琥珀。
  await setTime(page, bj('11:45'))
  await expect(market).toHaveText('午休', { timeout: 10_000 })
  await expect(market).toHaveAttribute('data-market-status', 'break')
  const lunch = await colorOf(market)
  expect(lunch).not.toBe(open)
  expect(lunch).toBe(await token(page, '--signal-amber'))

  // 拨回连续竞价：又是「开盘」。
  await setTime(page, bj('13:30'))
  await expect(market).toHaveText('开盘', { timeout: 10_000 })
})

test('symbol-details-ashare-lunch-on-load', async ({ page }) => {
  await openDetails(page, ASHARE, bj('11:45'))
  await expect(details(page).locator('.kc-sd-market')).toHaveText('午休', { timeout: 10_000 })
})

test('symbol-details-note-button', async ({ page }) => {
  await openDetails(page)
  const panel = details(page)
  await panel.getByRole('button', { name: '写笔记' }).click()
  const dialog = page.getByRole('dialog', { name: `笔记 · ${SIMS[0]}` })
  await dialog.getByRole('textbox', { name: '笔记内容' }).fill('等回踩再看')
  await dialog.getByRole('button', { name: '存' }).click()
  await expect(dialog).toBeHidden()
  // 写过笔记的按钮改名「笔记」，染琥珀。
  const button = panel.getByRole('button', { name: '笔记', exact: true })
  await expect(button).toBeVisible()
  // 按钮有 0.12 秒的颜色过渡，轮询到落定。
  const amber = await token(page, '--signal-amber')
  await expect.poll(() => colorOf(button)).toBe(amber)
})

test('symbol-details-empty-states', async ({ page }) => {
  // 连着行情、联动组里没选品种：写明要选品种，不放样本数字。
  await openDetails(page, null)
  await expect(details(page)).toHaveCount(0)
  await expect(page.locator('#pane').getByRole('heading', { name: '选择一个品种看它的行情摘要' })).toBeVisible()
  await expect(page.getByTestId('sd-price')).toHaveCount(0)
})

test('symbol-details-offline-states', async ({ page }) => {
  // 没连行情：写明原因，没有任何数字。
  await openPanel(page, { kind: 'symbolDetails', symbol: null, connect: false, width: 340, height: 360 })
  await expect(page.locator('#pane').getByRole('heading', { name: '连上行情后显示' })).toBeVisible()
  await openPanel(page, { kind: 'symbolDetails', symbol: SIMS[0], connect: false, width: 340, height: 360 })
  await expect(page.locator('#pane')).toContainText('品种详情不显示任何数字')
  await expect(page.getByTestId('sd-price')).toHaveCount(0)
})
