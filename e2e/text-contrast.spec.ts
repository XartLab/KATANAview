// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { lowContrast } from './contrast'
import { laneClient, type Lane } from './lanes'
import { APP_ORIGIN, PAGE_ORIGIN, SERVICE_URL } from './local-service-support'
import { FIXED_TIME, SIM1, openPanel } from './support'
import { openApp } from './enter-app'

// 文字对比度 ≥ 4.5:1（#473，WCAG 1.4.3，来自 #470 的 P-01 到 P-04）：默认工作区（含图表图例）、主菜单与新建菜单、
// 品种选择器、下单面板、分析组件，Console 与 Graphite 各量一遍。按 WCAG 公式在真实渲染的颜色上量（e2e/contrast.ts 的 lowContrast），
// 禁用态豁免。整页的 axe 回归另见 e2e/a11y-regression.spec.ts；这里补的是 axe 量不到的：半透明叠层的底、不同主题的全部文字。
// 画在画布上的文字不在这里：市场深度的数字另有 e2e/dom-contrast.spec.ts。

const THEMES = ['console', 'graphite'] as const
type Theme = (typeof THEMES)[number]

const setTheme = async (page: Page, theme: Theme) => {
  await page.evaluate((name) => document.documentElement.setAttribute('data-theme', name), theme)
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
  // 颜色有过渡，等走完再量。
  await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== 'running'))
}

const expectReadable = async (page: Page, root: string, what: string) =>
  expect(await lowContrast(page, root, 40), `${what}：对比度不到 4.5:1 的文字`).toEqual([])

test.describe('完整界面', () => {
  test.use({ baseURL: APP_ORIGIN, viewport: { width: 1440, height: 900 } })

  const lanes = laneClient(SERVICE_URL, process.env.KATANA_TEST_ADMIN_TOKEN ?? '')
  const made = new WeakMap<Page, Lane>()
  test.afterEach(async ({ page }) => {
    const lane = made.get(page)
    if (lane) await lanes.remove(lane).catch(() => {})
  })

  const chart = (page: Page) => page.locator('.kc-panel', { has: page.locator('.kc-chart-plot') }).first()

  async function openWorkspace(page: Page) {
    const lane = await lanes.create(FIXED_TIME)
    made.set(page, lane)
    await page.addInitScript((endpoint) => {
      Object.assign(window, {
        katanaDesktop: { service: () => Promise.resolve(endpoint), onServiceChanged: () => () => {} },
      })
    }, lane.endpoint)
    await page.clock.setFixedTime(FIXED_TIME)
    await openApp(page)
    await page.getByRole('button', { name: '连接模拟行情' }).click()
    await expect(chart(page).getByRole('button', { name: /^品种：/ })).toBeVisible({ timeout: 20_000 })
    // 默认工作区（账户首屏，#492）里自选是图表后面的页签，不在首屏：这里等账户和运行中心画上。
    await expect(page.getByRole('region', { name: /^账户/ })).toBeVisible()
    await expect(page.getByRole('region', { name: /^运行中心/ })).toBeVisible()
    await expect(page.locator('.kc-legend-kv.is-value').first()).not.toHaveText('')
    await page.evaluate(() => document.fonts.ready)
  }

  for (const theme of THEMES) {
    test(`${theme}：默认工作区（图表图例、自选、各面板标题）的文字 ≥ 4.5:1`, async ({ page }) => {
      await openWorkspace(page)
      await setTheme(page, theme)
      // 图例里「开 / 高 / 低 / 收」的名字是 P-01 的主角：先证明它们在页面上。
      await expect(page.locator('.kc-legend-kv i').first()).toBeVisible()
      await expectReadable(page, 'body', '默认工作区')
    })

    test(`${theme}：主菜单与「新建」菜单（信息行、「未实装」提示）的文字 ≥ 4.5:1`, async ({ page }) => {
      await openWorkspace(page)
      await setTheme(page, theme)
      await page.getByRole('button', { name: '打开菜单' }).click()
      await expect(page.getByRole('menu', { name: '打开菜单' })).toBeVisible()
      await expect(page.locator('.kc-menu-info-row').first()).toBeVisible()
      await expectReadable(page, 'body', '主菜单')
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: '新建' }).click()
      await page.getByRole('menuitem', { name: /^新面板/ }).click()
      await page.getByRole('menuitem', { name: /^终端/ }).click()
      await expect(page.getByRole('menuitem', { name: '下单面板' })).toBeVisible()
      await expectReadable(page, 'body', '新建菜单')
    })

    test(`${theme}：品种选择器（交易所标记、过滤胶囊、永续标签）的文字 ≥ 4.5:1`, async ({ page }) => {
      await openWorkspace(page)
      await setTheme(page, theme)
      await chart(page)
        .getByRole('button', { name: /^品种：/ })
        .click()
      await expect(page.getByRole('dialog', { name: /品种/ })).toBeVisible()
      await expect(page.getByRole('grid', { name: '资产' }).getByRole('row').first()).toBeVisible()
      await expectReadable(page, 'body', '品种选择器')
    })
  }
})

test.describe('面板测试台', () => {
  test.use({ baseURL: PAGE_ORIGIN })

  for (const theme of THEMES) {
    test(`${theme}：下单面板（限价 / 止损分段、开关、次要说明）的文字 ≥ 4.5:1`, async ({ page }) => {
      await openPanel(page, { kind: 'orderTicket', symbol: SIM1, width: 420, height: 620 })
      await page.evaluate((start) => window.panelHarness.replay(start, 10, 'harness', 'all'), FIXED_TIME - 3_600_000)
      await page.evaluate(async (instrument) => {
        const result = await window.panelHarness.execution.openReplayAccount({
          name: '回放',
          instrument,
          currency: 'USDT',
          initialCash: '10000',
          commissionRate: '0.0004',
        })
        if (!result.ok) throw new Error(result.message)
      }, SIM1)
      await expect(page.locator('#pane').getByRole('button', { name: '限价', exact: true })).toBeVisible()
      await setTheme(page, theme)
      await expectReadable(page, '#pane', '下单面板')
    })

    test(`${theme}：分析组件（直方图坐标轴、读数）的文字 ≥ 4.5:1`, async ({ page }) => {
      await openPanel(page, { kind: 'analysis', symbol: SIM1, group: 'A', width: 560, height: 360 })
      await expect(page.locator('.kc-an-hist rect.is-up')).not.toHaveCount(0)
      await expect(page.locator('.kc-an-hist-axis').first()).toBeVisible()
      await setTheme(page, theme)
      await expectReadable(page, '#pane', '分析组件')
    })

    test(`${theme}：图表图例的「开 / 高 / 低 / 收」≥ 4.5:1`, async ({ page }) => {
      await openPanel(page, { kind: 'chart' })
      await expect(page.locator('.kc-legend-kv.is-value').first()).not.toHaveText('')
      await setTheme(page, theme)
      await expect(page.locator('.kc-legend-kv i').first()).toBeVisible()
      await expectReadable(page, '#pane', '图表图例')
    })
  }
})
