// SPDX-License-Identifier: AGPL-3.0-only
import type { Locator, Page } from '@playwright/test'
import { closeConnections, openConnections, openCryptoPaper } from './journeys/agent-kit'
import { addPanel, chart, chartBar } from './journeys/app'
import { connectSim, expect, openApp, test } from './journeys/okx'

// 跨面板悬停价同步（「一处动，处处动」先悬停）：
// 同一联动组、同一品种下，鼠标在图表、订单簿、深度曲线与下单面板之间移动时共享同一悬停价：
// - 图表悬停 -> 订单簿亮起最近价位行、深度曲线标出位置或边沿引导、下单面板显示只读「悬停」价（不改价格输入框）；
// - 订单簿悬停 -> 图表叠加层画出水平引导线与价格标、深度曲线同步、下单面板显示对应价；
// - 图表直接滑入订单簿 -> 图表晚到的离开清空不会抹掉订单簿刚接手的悬停价；
// - 下单面板价格框悬停 -> 图表同步回指该价；
// - 鼠标移开 -> 所有面板立即收起高亮与引导；
// - 切到不同联动组 -> 互不干扰。

test.use({ viewport: { width: 1600, height: 900 } })

const nextTwoFrames = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      }),
  )

async function openFourLinkedPanels(page: Page) {
  await openApp(page, '/', { firstScreen: true })
  await connectSim(page)
  const chartRegion = chart(page)
  await expect(chartRegion.getByRole('group', { name: 'SIM1USDT.P 图表' })).toContainText(/最新一根.*现价 \d/, {
    timeout: 20_000,
  })
  // 切到 5m 周期，让价格区间贴近盘口可见档位。
  await chartBar(page).getByRole('button', { name: '5m', exact: true }).click()

  // 开一个本机模拟加密账户（「练习」），让右侧下单面板进入可下单状态。
  const connections = await openConnections(page, '连接')
  await openCryptoPaper(connections)
  await closeConnections(page)

  // 在图表所在格下方分出深度曲线（同组 A、同品种），组成图表 / 深度曲线 / 订单簿 / 下单面板四联视图。
  await chartRegion.locator('.kc-chart-plot').click()
  await addPanel(page, '深度曲线')
  const depthTab = page.getByRole('tab', { name: /^深度曲线/ })
  await expect(depthTab).toBeVisible()
  const from = (await depthTab.boundingBox())!
  const cell = (await page.getByRole('region', { name: /^深度曲线/ }).boundingBox())!
  await page.mouse.move(from.x + 20, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(from.x + 40, from.y + 30, { steps: 5 })
  await page.mouse.move(cell.x + cell.width / 2, cell.y + cell.height - 12, { steps: 10 })
  await page.mouse.up()

  await expect(chartRegion.locator('.kc-live-chart')).toBeVisible({ timeout: 20_000 })
  const orderBook = page.getByRole('region', { name: /^订单簿 / })
  const depthChart = page.getByRole('region', { name: /^深度曲线 / })
  const orderTicket = page.getByRole('region', { name: /^下单/ })
  await expect(orderBook.locator('.kc-ob-row').first()).toBeVisible({ timeout: 20_000 })
  await expect(depthChart.locator('.k-depth-plot')).toBeVisible({ timeout: 20_000 })
  await expect(orderTicket.locator('[data-slot="order-ticket"]')).toBeVisible({ timeout: 20_000 })
  return { chartRegion, orderBook, depthChart, orderTicket }
}

const canvasHash = (panel: Locator, index: number) =>
  panel.evaluate((el, idx) => {
    const canvases = el.querySelectorAll('.kc-live-chart canvas')
    const target = canvases[idx] as HTMLCanvasElement | undefined
    if (!target) return 0
    const ctx = target.getContext('2d')
    if (!ctx) return 0
    const data = ctx.getImageData(0, 0, target.width, target.height).data
    let hash = 0
    for (let i = 0; i < data.length; i += 32) {
      hash = (hash * 31 + data[i]! + data[i + 1]! * 7 + data[i + 2]! * 13 + data[i + 3]! * 17) | 0
    }
    return hash
  }, index)

test('同组同品种下图表、订单簿、深度曲线与下单面板双向共享鼠标悬停价，跨组隔离且不改动下单输入', async ({
  page,
  rig: _rig,
}) => {
  test.setTimeout(120_000)
  const { chartRegion, orderBook, depthChart, orderTicket } = await openFourLinkedPanels(page)

  const priceInput = orderTicket.locator('input[id$="-price"]').first()
  await expect(priceInput).toBeVisible()
  const initialInputValue = await priceInput.inputValue()

  // 1. 悬停在订单簿某一档 -> 图表叠加层画水平引导线、深度曲线给出标示、下单面板显示只读「悬停」价，且不改价格输入框。
  const baseOverlayHash = await canvasHash(chartRegion, 1)
  const askRow = orderBook.locator('.kc-ob-side[data-side="ask"] .kc-ob-row').last()
  await expect(askRow).toBeVisible()
  const askBox = (await askRow.boundingBox())!
  await page.mouse.move(askBox.x + askBox.width / 2, askBox.y + askBox.height / 2)

  const hoverBadge = orderTicket.locator('[data-slot="ticket-hover-price"]')
  await expect(hoverBadge).toBeVisible({ timeout: 5_000 })
  await expect(hoverBadge).toContainText('悬停')
  await expect(priceInput).toHaveValue(initialInputValue)

  await expect(async () => {
    const nextOverlayHash = await canvasHash(chartRegion, 1)
    expect(nextOverlayHash).not.toBe(baseOverlayHash)
  }).toPass({ timeout: 5_000 })

  const depthIndicator = depthChart.locator('.k-depth-cross, [data-slot="depth-hover-edge"]')
  await expect(depthIndicator.first()).toBeVisible({ timeout: 5_000 })

  // 2. 鼠标移到工作区顶栏（离开所有交易面板）-> 各面板悬停状态立即收起。
  await page.mouse.move(20, 12)
  await expect(hoverBadge).toHaveCount(0, { timeout: 5_000 })
  await expect(orderBook.locator('.kc-ob-row[data-linked-hover="true"]')).toHaveCount(0)
  await expect(depthIndicator).toHaveCount(0)

  // 3. 悬停在图表主绘图区 -> 下单面板与深度曲线立刻同步；扫过现价附近时订单簿亮起唯一对应价位行。
  const plotBox = (await chartRegion.locator('.kc-live-chart').boundingBox())!
  await page.mouse.move(plotBox.x + plotBox.width * 0.45, plotBox.y + plotBox.height * 0.4)
  await expect(hoverBadge).toBeVisible({ timeout: 5_000 })
  await expect(depthIndicator.first()).toBeVisible({ timeout: 5_000 })

  let matchedBook = false
  for (let step = 0; step < 32 && !matchedBook; step++) {
    const frac = 0.14 + step * 0.02
    await page.mouse.move(plotBox.x + plotBox.width * 0.45, plotBox.y + plotBox.height * frac)
    await nextTwoFrames(page)
    const count = await orderBook.locator('.kc-ob-row[data-linked-hover="true"]').count()
    if (count === 1) matchedBook = true
  }
  expect(matchedBook).toBe(true)
  await expect(orderBook.locator('.kc-ob-row[data-linked-hover="true"]')).toHaveCount(1)
  await expect(hoverBadge).toBeVisible()
  await expect(priceInput).toHaveValue(initialInputValue)

  // 3b. 鼠标直接从图表滑进订单簿（不经空白区）：图表的离开清空不能抹掉订单簿刚接手的悬停价。
  const handoffAsk = orderBook.locator('.kc-ob-side[data-side="ask"] .kc-ob-row').last()
  const handoffBox = (await handoffAsk.boundingBox())!
  await page.mouse.move(handoffBox.x + handoffBox.width / 2, handoffBox.y + handoffBox.height / 2)
  await nextTwoFrames(page)
  await expect(hoverBadge).toBeVisible({ timeout: 5_000 })

  // 4. 悬停在下单面板价格框 -> 图表叠加层同步响应，离开后清空。
  await page.mouse.move(20, 12)
  await expect(hoverBadge).toHaveCount(0, { timeout: 5_000 })
  const inputBox = (await priceInput.boundingBox())!
  const overlayBeforeTicket = await canvasHash(chartRegion, 1)
  await page.mouse.move(inputBox.x + inputBox.width / 2, inputBox.y + inputBox.height / 2)
  await expect(async () => {
    const nextOverlayHash = await canvasHash(chartRegion, 1)
    expect(nextOverlayHash).not.toBe(overlayBeforeTicket)
  }).toPass({ timeout: 5_000 })

  // 5. 把下单面板切到联动组 B -> 再悬停在组 A 的订单簿时，组 A 的图表已收到悬停线，但组 B 下单面板不跟随。
  await page.mouse.move(20, 12)
  await expect(hoverBadge).toHaveCount(0, { timeout: 5_000 })
  const ticketGroupBtn = orderTicket.getByRole('button', { name: /联动组/ })
  await ticketGroupBtn.click()
  await page.getByRole('menuitemcheckbox', { name: /^联动组 B/ }).click()
  const overlayBeforeGroupB = await canvasHash(chartRegion, 1)
  await page.mouse.move(askBox.x + askBox.width / 2, askBox.y + askBox.height / 2)
  await expect(async () => {
    const nextOverlayHash = await canvasHash(chartRegion, 1)
    expect(nextOverlayHash).not.toBe(overlayBeforeGroupB)
  }).toPass({ timeout: 5_000 })
  await expect(hoverBadge).toHaveCount(0)
})
