// SPDX-License-Identifier: AGPL-3.0-only
import { test as base, expect, type Page } from '@playwright/test'
import { laneClient, type Lane } from './lanes'
import { APP_ORIGIN, SERVICE_URL } from './local-service-support'
import { openApp } from './enter-app'

// 模拟盘的除权与分红（#2984，TSP P11）：从全新的浏览器起，连上模拟行情，开一个 A 股模拟盘账户，股权登记日买 1000 股模拟深主板（004998），
// 把车道的时钟拨到除权日：仓位变成 1300 股（10 送 3），代码旁出现「除权」，点开看到「10 送 3 派 5 元（税前）」、前后股数、红利已到账，
// 再点「方案原文与来源」看到方案原文与数据源。模拟深主板在 SIM_EX_RIGHTS_DATE（2026-06-15）有一次 10 送 3 派 5，价格路径在那天按参考价跳下来
// （packages/market/src/sim/ashare.ts），模拟事件日历给的是同一次方案（packages/service/src/dev/sim-ashare-events.ts）。

const lanes = laneClient(SERVICE_URL, process.env.KATANA_TEST_ADMIN_TOKEN ?? '')
const at = (text: string) => Date.parse(`${text}+08:00`)
/** 股权登记日（周五）上午：买入。 */
const RECORD_DAY = at('2026-06-12T10:00:00')
/** 除权日（周一）上午：服务零点已经记好送转与红利。 */
const EX_DAY = at('2026-06-15T10:00:00')

const test = base.extend<{ lane: Lane }>({
  baseURL: APP_ORIGIN,
  viewport: { width: 1600, height: 900 },
  lane: async ({ page }, use) => {
    const lane = await lanes.create(RECORD_DAY)
    await page.addInitScript((endpoint) => {
      Object.assign(window, {
        katanaDesktop: { service: () => Promise.resolve(endpoint), onServiceChanged: () => () => {} },
      })
    }, lane.endpoint)
    await page.clock.setFixedTime(RECORD_DAY)
    await use(lane)
    await lanes.remove(lane).catch(() => {})
  },
})

async function setTime(page: Page, lane: Lane, time: number) {
  await lanes.setTime(lane, time)
  await page.clock.setFixedTime(time)
}

test('模拟盘在除权日记送转与红利，仓位表看得到公司行为', async ({ page, lane }) => {
  test.setTimeout(180_000)
  const positions = page.getByRole('region', { name: /^仓位/ })
  const row = positions.getByRole('row', { name: /004998/ })

  await test.step('1. 连上模拟行情，开一个 A 股模拟盘账户。', async () => {
    await openApp(page)
    await page.getByRole('button', { name: '连接模拟行情' }).click()
    await page.getByRole('button', { name: /个连接/ }).click()
    await page.getByRole('button', { name: '管理连接…' }).click()
    const dialog = page.getByRole('dialog', { name: '连接管理' })
    await dialog.getByRole('navigation', { name: '连接分类' }).getByRole('button', { name: '连接' }).click()
    const paper = dialog.getByRole('region', { name: '模拟盘' })
    await paper.getByRole('textbox', { name: '模拟盘账户名' }).fill('除权练习')
    await expect(paper.getByRole('combobox', { name: '模拟盘市场' })).toHaveText('A 股')
    await paper.getByRole('button', { name: '开模拟盘账户' }).click()
    await expect(paper.getByText('除权练习')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  })

  await test.step('2. 股权登记日买 1000 股模拟深主板。', async () => {
    await page
      .getByRole('button', { name: /^品种：/ })
      .first()
      .click()
    await page.keyboard.type('004998')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Escape')
    const depth = page.getByRole('region', { name: /^市场深度 004998/ })
    await depth.getByRole('textbox', { name: '数量' }).fill('1000')
    await depth.getByRole('button', { name: /^市价买入 1,?000 004998/ }).click()
    // 模拟盘的 A 股按实时行情的最新价成交：车道的时钟走一步，行情才推过来；没成交（还在途）就再走一步
    await page.getByRole('tab', { name: /^仓位/ }).click()
    let now = RECORD_DAY
    await expect(async () => {
      now += 30_000
      await setTime(page, lane, now)
      await expect(row).toContainText('多 1,000', { timeout: 2_000 })
    }).toPass({ timeout: 30_000 })
    await expect(row.getByRole('button', { name: /^公司行为/ })).toHaveCount(0)
  })

  await test.step('3. 拨到除权日：仓位 1300 股，代码旁写「除权」。', async () => {
    await setTime(page, lane, at('2026-06-12T15:06:00'))
    await setTime(page, lane, EX_DAY)
    await expect(row).toContainText('多 1,300', { timeout: 20_000 })
    await expect(row.getByRole('button', { name: /^公司行为：除权（最近一次除权日 2026-06-15）/ })).toBeVisible()
  })

  await test.step('4. 点「除权」：方案、日子、前后股数、红利已到账；展开看方案原文与来源。', async () => {
    await row.getByRole('button', { name: /^公司行为：除权/ }).click()
    const dialog = page.getByRole('dialog', { name: /^公司行为：/ })
    const item = dialog.getByRole('listitem', { name: '10 送 3 派 5 元（税前）' })
    await expect(item).toBeVisible()
    await expect(item).toContainText('红利已到账')
    await expect(item).toContainText('2026-06-12')
    await expect(item).toContainText('1,000 → 1,300')
    await expect(item).toContainText('500.00')
    await item.getByRole('button', { name: '方案原文与来源' }).click()
    await expect(item).toContainText('10送3股派5元(含税)')
    await expect(item).toContainText('sim · cn.events')
    await expect(item.getByRole('button', { name: '收起' })).toHaveAttribute('aria-expanded', 'true')
  })
})
