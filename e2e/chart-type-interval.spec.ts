// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 图上直接敲数字改周期（#225 PR 4，对齐表 TradingView 6.12）：图上第一个键是数字或逗号，开「改周期」小框，数字预填，回车切过去；
// 字母开头仍是搜品种；收藏周期的键是 Alt+1…0。测试台挂工具条，模拟行情，时间固定在 03:00 UTC。断言的都是用户看到的：
// 小框、框里的字和说明、周期按钮上的字、图上相邻两根柱的间隔、真实的键盘。

type Settings = Record<string, unknown>

async function openChart(page: Page, settings: Settings = {}) {
  await page.setViewportSize({ width: 1540, height: 520 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 1500,
    height: 440,
    settings: { favoriteTimeframes: ['H1', 'D'], ...settings },
    toolbar: true,
    search: true,
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  await page.locator('.kc-chart-plot').focus()
}

// 小框开着时页面其余部分对读屏是隐藏的（模态），所以按 aria-label 的 CSS 选，不按角色选。
const trigger = (page: Page) => page.locator('button[aria-label^="时间框架："]')
const dialog = (page: Page) => page.getByRole('dialog', { name: '改周期' })
const input = (page: Page) => dialog(page).getByRole('textbox', { name: '周期' })
const message = (page: Page) => dialog(page).getByRole('status')

/** 图上相邻两根柱的间隔（毫秒）里最常见的一个；当天最后一根被截短时有一个不同的，所以取众数。 */
const barStep = (page: Page) =>
  page.evaluate(() => {
    const bars = window.panelHarness.chart()?.mainSeries().bars() ?? []
    const counts = new Map<number, number>()
    for (let i = 1; i < bars.length; i++) {
      const step = bars[i]!.time - bars[i - 1]!.time
      counts.set(step, (counts.get(step) ?? 0) + 1)
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0
  })

test('图上按 7：开「改周期」小框，7 预填、光标在末尾；回车后按钮写 M7，图换成 7 分钟柱，小框关', async ({ page }) => {
  await openChart(page)
  await expect(trigger(page)).toHaveAttribute('aria-label', '时间框架：5m')
  await page.keyboard.press('7')
  await expect(dialog(page)).toBeVisible()
  await expect(input(page)).toHaveValue('7')
  await expect(input(page)).toBeFocused()
  await expect(message(page)).toHaveText('回车切到 7 分钟')
  const caret = await input(page).evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd])
  expect(caret).toEqual([1, 1])
  // 还没回车，周期不变。
  await expect(trigger(page)).toHaveAttribute('aria-label', '时间框架：5m')
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toBeHidden()
  await expect(trigger(page)).toHaveAttribute('aria-label', '时间框架：7m')
  await page.waitForFunction(
    () => {
      const bars = window.panelHarness.chart()?.mainSeries().bars() ?? []
      return bars.length > 5 && bars[2]!.time - bars[1]!.time === 7 * 60_000
    },
    undefined,
    { timeout: 20_000 },
  )
  expect(await barStep(page)).toBe(7 * 60_000)
  // 关了以后焦点回到图上，接着按键还管用。
  await expect(page.locator('.kc-chart-plot')).toBeFocused()
})

test('接着敲：4、5、s 回车 → S45；说明跟着输入变', async ({ page }) => {
  await openChart(page)
  await page.keyboard.press('4')
  await expect(input(page)).toBeFocused()
  await expect(message(page)).toHaveText('回车切到 4 分钟')
  await page.keyboard.type('5')
  await expect(message(page)).toHaveText('回车切到 45 分钟')
  await page.keyboard.type('s')
  await expect(input(page)).toHaveValue('45s')
  await expect(message(page)).toHaveText('回车切到 45 秒')
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toBeHidden()
  await expect(trigger(page)).toHaveAttribute('aria-label', '时间框架：45s')
})

test('快速连敲 4、5、s、回车：键不丢，不会在小框里重开一个', async ({ page }) => {
  await openChart(page)
  await page.keyboard.type('45s')
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toBeHidden()
  await expect(trigger(page)).toHaveAttribute('aria-label', '时间框架：45s')
})

test('框刚开、焦点还在图上时到的键接在框里的字后面：同一刻敲 4、5、s、回车，不会再开一个新框，也不丢字', async ({
  page,
}) => {
  await openChart(page)
  // 键都直接发给图，不管焦点挪进输入框了没有（真实敲得再快，焦点挪进去也要等渲染完，这里把这段空档拉到最长）；
  // 每个键之间让出一个微任务，好让 React 把上一个键的更新渲染掉（真实的键本来就是一个一个任务）。
  await page.evaluate(async () => {
    const plot = document.querySelector('.kc-chart-plot')!
    for (const key of ['4', '5', 's']) {
      plot.dispatchEvent(
        new KeyboardEvent('keydown', { key, code: `Key${key.toUpperCase()}`, bubbles: true, cancelable: true }),
      )
      await Promise.resolve()
    }
  })
  await expect(dialog(page)).toBeVisible()
  await expect(input(page)).toHaveValue('45s')
  await expect(message(page)).toHaveText('回车切到 45 秒')
  await page.evaluate(() => {
    document
      .querySelector('.kc-chart-plot')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }))
  })
  await expect(dialog(page)).toBeHidden()
  await expect(trigger(page)).toHaveAttribute('aria-label', '时间框架：45s')
})

test('逗号开空框；输入 3h 回车 → H3，60 折成 H1，1440 折成 D', async ({ page }) => {
  await openChart(page)
  await page.keyboard.press(',')
  await expect(dialog(page)).toBeVisible()
  await expect(input(page)).toHaveValue('')
  await expect(message(page)).toContainText('先输入周期')
  await page.keyboard.type('3H')
  await page.keyboard.press('Enter')
  await expect(trigger(page)).toHaveAttribute('aria-label', '时间框架：3h')
  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.press('6')
  await page.keyboard.type('0')
  await expect(message(page)).toHaveText('回车切到 1 小时')
  await page.keyboard.press('Enter')
  await expect(trigger(page)).toHaveAttribute('aria-label', '时间框架：1h')
  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.type('1440')
  await expect(message(page)).toHaveText('回车切到 1 日')
  await page.keyboard.press('Enter')
  await expect(trigger(page)).toHaveAttribute('aria-label', '时间框架：D')
})

test('月要大写 M：6M 是 6 个月，6m 是 6 分钟', async ({ page }) => {
  await openChart(page)
  await page.keyboard.type('6M')
  await expect(message(page)).toHaveText('回车切到 6 月')
  await page.keyboard.press('Enter')
  await expect(trigger(page)).toHaveAttribute('aria-label', '时间框架：6M')
  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.type('6m')
  await expect(message(page)).toHaveText('回车切到 6 分钟')
  await page.keyboard.press('Enter')
  await expect(trigger(page)).toHaveAttribute('aria-label', '时间框架：6m')
})

test('字母开头仍是搜品种：按 B 开品种搜索，不开「改周期」小框', async ({ page }) => {
  await openChart(page)
  await page.keyboard.press('B')
  await expect(page.locator('.kc-ss')).toBeVisible()
  await expect(dialog(page)).toHaveCount(0)
  await expect(trigger(page)).toHaveAttribute('aria-label', '时间框架：5m')
})

test('按 7 后 Esc：小框关，周期不变', async ({ page }) => {
  await openChart(page)
  await page.keyboard.press('7')
  await expect(dialog(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toBeHidden()
  await expect(trigger(page)).toHaveAttribute('aria-label', '时间框架：5m')
  const sets = await page.evaluate(() => window.panelHarness.actions.filter((action) => action.type === 'set'))
  expect(sets).toEqual([])
})

test('不合法的不让切：按 0 回车给原因，小框不关、周期不变；改成合法的再回车才切', async ({ page }) => {
  await openChart(page)
  await page.keyboard.press('0')
  await expect(message(page)).toHaveText('周期要大于 0')
  await expect(message(page)).toHaveClass(/is-bad/)
  await expect(input(page)).toHaveAttribute('aria-invalid', 'true')
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toBeVisible()
  await expect(trigger(page)).toHaveAttribute('aria-label', '时间框架：5m')
  // 超上限、认不得的单位。
  await input(page).fill('1441')
  await expect(message(page)).toHaveText('不带单位的数字是分钟，最大 1440')
  await input(page).fill('61s')
  await expect(message(page)).toHaveText('秒最大 59')
  await input(page).fill('7x')
  await expect(message(page)).toContainText('不认识的单位 x')
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toBeVisible()
  expect(await page.evaluate(() => window.panelHarness.actions.filter((action) => action.type === 'set'))).toEqual([])
  await input(page).fill('15')
  await expect(input(page)).toHaveAttribute('aria-invalid', 'false')
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toBeHidden()
  await expect(trigger(page)).toHaveAttribute('aria-label', '时间框架：15m')
})

test('非时间柱当前时，敲数字仍是改成时间柱周期', async ({ page }) => {
  await openChart(page, { barType: 'range', barSize: 100 })
  await expect(trigger(page)).toHaveText(/^范围图 100/)
  await page.keyboard.type('7')
  await page.keyboard.press('Enter')
  await expect(trigger(page)).toHaveAttribute('aria-label', '时间框架：7m')
  expect(await page.evaluate(() => window.panelHarness.actions.filter((action) => action.type === 'set'))).toEqual([
    { type: 'set', key: 'barType', value: 'time' },
    { type: 'set', key: 'timeframe', value: 'M7' },
  ])
})

test('收藏周期的键是 Alt+1…0：Alt+1 切第 1 个收藏，Alt+2 切第 2 个；裸数字 1 开小框而不切收藏', async ({ page }) => {
  await openChart(page)
  await page.keyboard.press('Alt+1')
  await expect(trigger(page)).toHaveAttribute('aria-label', '时间框架：1h')
  await page.keyboard.press('Alt+2')
  await expect(trigger(page)).toHaveAttribute('aria-label', '时间框架：D')
  await expect(dialog(page)).toHaveCount(0)
  await page.keyboard.press('1')
  await expect(dialog(page)).toBeVisible()
  await expect(input(page)).toHaveValue('1')
  await page.keyboard.press('Escape')
  await expect(trigger(page)).toHaveAttribute('aria-label', '时间框架：D')
  // 周期按钮的提示写着新键。
  await expect(trigger(page)).toHaveAttribute('title', /Alt\+1–0/)
})
