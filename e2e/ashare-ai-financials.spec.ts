// SPDX-License-Identifier: AGPL-3.0-only
import { connectionDialog, showAgents } from './journeys/agent-kit.ts'
import { expect, test, type Page } from '@playwright/test'
import { enterApp, openApp } from './enter-app'
import { laneClient, type Lane } from './lanes'
import { APP_ORIGIN, SERVICE_URL } from './local-service-support'

// AI 财务分析（#3009，TSP C06）：整个应用连测试车道的模拟 A 股（605990 模拟沪主板），模拟 Agent 按请求里的机器行交稿。走用户的路：
// 品种详情的「财务」→ 工具条上的「AI 财务分析」→ 生成前的覆盖说明 → 「让 Agent 写」把请求放进对话输入框 → 发送 → 稿作为草稿收进来，
// 每句的数由平台填、带报告期 → 接受 → 时钟拨到三季报公告后，再请它写一份 → 历史按报告期归档两份，挑旧的对比，关注点标「新」「消失」→
// 复制出的 Markdown 带报告期脚注 → 刷新以后历史还在（IndexedDB）。
test.use({
  baseURL: APP_ORIGIN,
  viewport: { width: 1600, height: 1300 },
  permissions: ['clipboard-read', 'clipboard-write'],
})

/** 2026 中报（08-22 公告）已生效、三季报（10-27 公告）还没出的一天晚上；后面拨到三季报生效以后。 */
const H1 = Date.parse('2026-09-01T20:00:00+08:00')
const Q3 = Date.parse('2026-10-28T20:00:00+08:00')
const lanes = laneClient(SERVICE_URL, process.env.KATANA_TEST_ADMIN_TOKEN ?? '')
let lane: Lane | null = null

test.afterEach(async () => {
  if (lane) await lanes.remove(lane).catch(() => {})
  lane = null
})

const ai = (page: Page) => page.getByTestId('fin-ai')
const financials = (page: Page) => page.getByTestId('sd-financials')
const chart = (page: Page) => page.locator('.kc-panel', { has: page.locator('.kc-chart-plot') }).first()

/** 发出「让 Agent 写」放进输入框的那段话，等对话里收进的稿卡数到第 nth 份（问题接在原对话里，前面的稿卡还在），再切回品种详情。 */
async function askAndReceive(page: Page, period: string, nth: number) {
  const received = page.locator('[data-brief="financials"]').filter({ hasText: '已收进「AI 财务分析」' })
  await ai(page)
    .getByRole('button', { name: /^让 Agent (重)?写$/ })
    .click()
  const input = page.getByRole('textbox', { name: '给 Agent 的话' })
  await expect(input).toHaveValue(new RegExp(`katana-brief module=financials symbol=605990\\.XSHG latest=${period}`))
  // 原对话读回来之前按回车不发送：先等前面那几份稿卡出来。
  await expect(received).toHaveCount(nth - 1)
  await input.press('Enter')
  await expect(received).toHaveCount(nth, { timeout: 30_000 })
  await page.getByRole('tab', { name: /^品种详情/ }).click()
}

test('AI 财务分析：覆盖说明、Agent 写稿、平台取数带报告期、接受、按报告期归档、新旧对比、复制、刷新还在（#3009）', async ({
  page,
}) => {
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  lane = await lanes.create(H1)
  await page.addInitScript((endpoint) => {
    Object.assign(window, {
      katanaDesktop: {
        service: () => Promise.resolve(endpoint),
        onServiceChanged: () => () => {},
        setAppearance: () => {},
      },
    })
  }, lane.endpoint)
  await page.clock.setFixedTime(H1)
  await openApp(page)

  await test.step('1. 连模拟行情与模拟 Agent，图上敲拼音首字母换到 605990，品种详情的财务工具条上有「AI 财务分析」', async () => {
    await page.getByRole('button', { name: '连接模拟行情' }).click()
    await page.getByRole('button', { name: /个连接/ }).click()
    await page.getByRole('button', { name: '管理连接…' }).click()
    const dialog = connectionDialog(page)
    await showAgents(dialog)
    await dialog
      .getByRole('list', { name: '对话面板的 Agent' })
      .getByRole('button', { name: '连接 模拟 Agent' })
      .click()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await chart(page)
      .locator('.kc-chart-plot')
      .click({ position: { x: 200, y: 200 } })
    await page.keyboard.press('m')
    const search = page.getByRole('dialog')
    await expect(search).toBeVisible()
    for (const letter of 'nhzb') await page.keyboard.press(letter)
    await expect(search.getByRole('row').first()).toContainText('605990')
    await page.keyboard.press('Enter')
    await expect(financials(page).getByTestId('fin-latest')).toContainText('2026 中报', { timeout: 30_000 })
  })

  await test.step('2. 打开：生成前写明看得到几期、最近几期齐不齐；还没有稿', async () => {
    await financials(page)
      .getByRole('button', { name: /^AI 财务分析/ })
      .click()
    await expect(ai(page)).toBeVisible()
    const coverage = ai(page).getByTestId('fin-ai-coverage')
    await expect(coverage).toContainText('截至 2026-09-01')
    await expect(coverage).toContainText(/看得到 \d+ 期；最近 8 期齐全（2024 三季报 到 2026 中报）/)
    await expect(ai(page)).toContainText('这只票还没有分析稿')
  })

  await test.step('3. 让 Agent 写：请求放进输入框，发出去，稿作为草稿收进来；数由平台填、句后写报告期与口径', async () => {
    await askAndReceive(page, '2026-06-30', 1)
    await expect(ai(page).getByTestId('fin-ai-state')).toHaveText('2026 中报 · 草稿')
    const summary = ai(page).locator('[data-block="summary"] li').first()
    // 句子里是平台填的数：金额写亿、同比写百分数，没有占位符。
    await expect(summary).toContainText(/单季营收 [\d,.]+亿，同比 [+−]\d+\.\d{2}%/)
    await expect(summary).not.toContainText('{')
    // 出处是句末的上标脚注：同一行只编一个号，悬停写「表 · 报告期 · 行」，点了高亮稿末来源清单里那一条。
    await expect(summary.locator('.kc-finai-fn')).toHaveText(['1', '2', '3', '4'])
    await expect(summary.locator('.kc-finai-fn').first()).toHaveAttribute(
      'title',
      /财务报表 · 2026 中报 · 605990\.XSHG 2026-06-30 那一行/,
    )
    await expect(ai(page).locator('.k-cite')).toHaveCount(1)
    await summary.locator('.kc-finai-fn').nth(2).click()
    await expect(ai(page).locator('[data-block="sources"] li.is-active')).toContainText('2025 中报')
    // 平台写的口径说明与数据缺口单列；手写数字、没有引用的那句没显示。
    await expect(ai(page).locator('[data-block="basis"]')).toContainText('按公告日对齐，截至 2026-09-01')
    await expect(ai(page).locator('[data-block="gaps"]')).toBeVisible()
    await expect(ai(page).locator('.kc-finai-hidden')).toContainText('另有 1 句格式不对，没显示')
  })

  await test.step('4. 接受：状态变成已接受，审稿条没了', async () => {
    await ai(page).getByRole('button', { name: '接受', exact: true }).click()
    await expect(ai(page).getByTestId('fin-ai-state')).toHaveText('2026 中报 · 已接受')
    await expect(ai(page).getByRole('group', { name: '审稿' })).toHaveCount(0)
  })

  await test.step('5. 拨到三季报生效以后再写一份：按（代码，最新报告期）归档成两档，挑中报那份对比，关注点有「新」与「消失」', async () => {
    await lanes.setTime(lane!, Q3)
    await page.clock.setFixedTime(Q3)
    await expect(financials(page).getByTestId('fin-latest')).toContainText('2026 三季报', { timeout: 30_000 })
    await askAndReceive(page, '2026-09-30', 2)
    await expect(ai(page).getByTestId('fin-ai-state')).toHaveText('2026 三季报 · 草稿')
    const history = ai(page).locator('.kc-finai-history')
    await history.locator('summary').click()
    await expect(history.locator('li')).toHaveCount(2)
    await expect(history.locator('li').nth(0)).toContainText('2026 三季报')
    await expect(history.locator('li').nth(1)).toContainText('2026 中报')
    await history.getByRole('button', { name: '跟它对比' }).click()
    const compare = ai(page).getByTestId('fin-ai-compare')
    await expect(compare).toContainText('关注点与风险：新出现 1 条，消失 1 条')
    await expect(compare.locator('[data-side="newer"] .k-diffmark.is-added')).toHaveText('新')
    await expect(compare.locator('[data-side="older"] .k-diffmark.is-removed')).toHaveText('消失')
    await expect(compare.locator('[data-side="older"] h4')).toContainText('2026 中报 · 已接受')
  })

  await test.step('6. 复制：Markdown 里四块与报告期脚注都在', async () => {
    await compare(page).getByRole('button', { name: '关闭对比' }).click()
    await ai(page).getByRole('button', { name: '复制', exact: true }).click()
    await expect(ai(page).getByRole('button', { name: '已复制' })).toBeVisible()
    const text = await page.evaluate(() => navigator.clipboard.readText())
    expect(text).toContain('## 报告摘要')
    expect(text).toContain('## 口径说明')
    expect(text).toMatch(
      /\[\^1\]: cn\.financials · 2026 三季报 · 605990\.XSHG 2026-09-30 那一行（2026-10-27 公告） · 引了：营业总收入（单季）/,
    )
  })

  await test.step('7. 刷新：历史两份还在（存在浏览器的 IndexedDB 里）', async () => {
    await page.reload()
    await enterApp(page)
    await financials(page)
      .getByRole('button', { name: /^AI 财务分析/ })
      .click({ timeout: 30_000 })
    const history = ai(page).locator('.kc-finai-history')
    await history.locator('summary').click()
    await expect(history.locator('li')).toHaveCount(2)
  })
  expect(errors).toEqual([])
})

const compare = (page: Page) => ai(page).getByTestId('fin-ai-compare')
