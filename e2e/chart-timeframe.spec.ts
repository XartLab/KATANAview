// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 周期面板（#223）：工具条上的周期按钮点开是一列分节的面板（照 TradingView 的周期下拉，节按 ATAS 的柱种）。
// 测试台挂上工具条（toolbar=on），模拟行情，时间固定在 03:00 UTC。断言的都是用户看得到的：按钮上的字、图例、面板里的行与星、
// 工具条上出现的收藏、真实的点击与键盘。折叠的节、自定义的周期是个人偏好，测试台把它们存在页面里（存取本身在 store.test.ts 里测）。

type Settings = Record<string, unknown>

/** 宽一点，工具条上的周期按钮才不进 ⋮。 */
async function openChart(page: Page, settings: Settings = {}, width = 1500) {
  await page.setViewportSize({ width: width + 40, height: 520 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width,
    height: 440,
    settings: { favoriteTimeframes: ['H1', 'D'], ...settings },
    toolbar: true,
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
}

const trigger = (page: Page) => page.getByRole('button', { name: /^时间框架：/ })
const panel = (page: Page) => page.getByRole('dialog', { name: '时间框架' })
const favorites = (page: Page) => page.getByRole('group', { name: '收藏的时间框架' })
const section = (page: Page, name: string) => panel(page).getByRole('group', { name, exact: true })

/** 添加自定义周期对话框里选类型（单位或非时间柱）。 */
async function pickKind(page: Page, name: string) {
  await page.getByRole('dialog', { name: '添加自定义周期' }).getByRole('combobox', { name: '类型' }).click()
  await page.getByRole('option', { name, exact: true }).click()
}

/** 图上的柱：开盘时间。 */
const barTimes = (page: Page) =>
  page.evaluate(() =>
    window.panelHarness
      .chart()!
      .mainSeries()
      .bars()
      .map((bar) => bar.time),
  )

/** 等图换成这个周期的柱：相邻两根的间隔（每天第一根之外）都是 step，且每根都从当日 UTC 0 点起按 step 对齐。 */
async function expectBarsEvery(page: Page, step: number) {
  await expect
    .poll(async () => {
      const times = await barTimes(page)
      if (times.length < 10) return 'few'
      const aligned = times.every((time) => (time - Math.floor(time / 86_400_000) * 86_400_000) % step === 0)
      const gaps = times.slice(1).map((time, index) => time - times[index])
      return aligned && gaps.every((gap) => gap <= step) && gaps.filter((gap) => gap === step).length > 5
        ? 'ok'
        : `step ${step}: ${gaps.slice(-4).join(',')} aligned=${aligned}`
    })
    .toBe('ok')
}

async function openPanelFor(page: Page) {
  await trigger(page).click()
  await expect(panel(page)).toBeVisible()
}

const settingsNow = (page: Page) =>
  page.evaluate(() => {
    const sets: Record<string, unknown> = {}
    for (const action of window.panelHarness.actions) if (action.type === 'set') sets[action.key] = action.value
    return sets
  })

test('点一行就切过去：范围图 100，按钮写 范围图 100，图换成 范围图柱，面板关上', async ({ page }) => {
  await openChart(page)
  await expect(trigger(page)).toHaveAttribute('aria-label', '时间框架：5m')
  await openPanelFor(page)
  await panel(page).getByRole('button', { name: '范围图 100', exact: true }).click()
  await expect(panel(page)).toBeHidden()
  await expect(trigger(page)).toHaveText(/^范围图 100/)
  await expect(page.locator('.kc-chart').getByText('范围图 100', { exact: true })).toBeVisible()
  // 图真的换成了 范围图柱：每根柱的高低差不超过 100 个最小价位（模拟行情最小价位 0.1），而且是从逐笔建的（带价位明细）。
  await page.waitForFunction(
    () => {
      const bars = window.panelHarness.chart()?.mainSeries().bars() ?? []
      return bars.length > 5 && bars.every((bar) => bar.priceVolumes !== undefined)
    },
    undefined,
    { timeout: 20_000 },
  )
  const heights = await page.evaluate(() =>
    window.panelHarness
      .chart()!
      .mainSeries()
      .bars()
      .slice(0, -1)
      .map((bar) => bar.high - bar.low),
  )
  expect(heights.length).toBeGreaterThan(5)
  expect(Math.max(...heights)).toBeLessThanOrEqual(10 + 1e-6)
  expect(await settingsNow(page)).toMatchObject({ barType: 'range', barSize: 100 })
})

test('点「5 分钟」行的星：工具条上出现 5m，面板不关，周期不变', async ({ page }) => {
  await openChart(page, { timeframe: 'M15' })
  await expect(favorites(page).getByRole('button', { name: '5m' })).toHaveCount(0)
  await openPanelFor(page)
  const star = panel(page).getByRole('button', { name: '收藏 5 分钟', exact: true })
  await expect(star).toHaveAttribute('aria-pressed', 'false')
  await star.click()
  await expect(star).toHaveAttribute('aria-pressed', 'true')
  await expect(panel(page)).toBeVisible()
  await expect(trigger(page)).toHaveAttribute('aria-label', '时间框架：15m')
  await expect(favorites(page).getByRole('button')).toHaveText(['5m', '1h', 'D'])
  // 只改了收藏，没切周期。
  const actions = await page.evaluate(() => window.panelHarness.actions)
  expect(actions).toEqual([{ type: 'set', key: 'favoriteTimeframes', value: ['M5', 'H1', 'D'] }])
  // 再点一下取消。
  await star.click()
  await expect(favorites(page).getByRole('button')).toHaveText(['1h', 'D'])
})

test('非时间柱也能收藏：范围图 100 的星点下去，工具条上出现「范围图 100」，点它切到 范围图柱', async ({ page }) => {
  await openChart(page)
  await openPanelFor(page)
  await panel(page).getByRole('button', { name: '收藏 范围图 100', exact: true }).click()
  await expect(favorites(page).getByRole('button')).toHaveText(['1h', 'D', '范围图 100'])
  await page.keyboard.press('Escape')
  await expect(panel(page)).toBeHidden()
  await favorites(page).getByRole('button', { name: '范围图 100' }).click()
  await expect(trigger(page)).toHaveAttribute('aria-label', '时间框架：范围图 100')
  await expect(favorites(page).getByRole('button', { name: '范围图 100' })).toHaveAttribute('aria-pressed', 'true')
})

test('Alt+数字键切收藏：收藏里有非时间柱时，第 N 个仍切对', async ({ page }) => {
  await openChart(page, { favoriteTimeframes: ['range:100', 'H1', 'D'] })
  // 排好的先后：H1、D、范围图 100。
  await expect(favorites(page).getByRole('button')).toHaveText(['1h', 'D', '范围图 100'])
  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.press('Alt+3')
  await expect(trigger(page)).toHaveAttribute('aria-label', '时间框架：范围图 100')
  await page.keyboard.press('Alt+2')
  await expect(trigger(page)).toHaveAttribute('aria-label', '时间框架：D')
  await page.keyboard.press('Alt+1')
  await expect(trigger(page)).toHaveAttribute('aria-label', '时间框架：1h')
})

test('添加自定义周期：Tick 37 出现在 Tick 节里并能选中，删掉后不见；Reversal 有 Probe 和回撤两个数', async ({
  page,
}) => {
  await openChart(page)
  await openPanelFor(page)
  await panel(page).getByRole('button', { name: '添加自定义…' }).click()
  const dialog = page.getByRole('dialog', { name: '添加自定义周期' })
  await expect(dialog).toBeVisible()
  await expect(panel(page)).toBeHidden()
  await pickKind(page, 'Tick')
  await dialog.getByRole('spinbutton', { name: '大小' }).fill('37')
  await dialog.getByRole('button', { name: '添加', exact: true }).click()
  await expect(dialog).toBeHidden()

  await openPanelFor(page)
  const tick = section(page, 'Tick')
  await expect(tick.getByRole('button', { name: 'Tick 37', exact: true })).toBeVisible()
  await expect(tick.getByRole('button', { name: '删除 Tick 37' })).toBeVisible()
  // 预设行没有删除图标。
  await expect(tick.getByRole('button', { name: /^删除 / })).toHaveCount(1)
  await tick.getByRole('button', { name: 'Tick 37', exact: true }).click()
  await expect(trigger(page)).toHaveText(/^Tick 37/)
  expect(await settingsNow(page)).toMatchObject({ barType: 'tick', barSize: 37 })

  // 当前选着它的时候，面板里它打勾；切到别的周期，再删。
  await openPanelFor(page)
  await expect(tick.getByRole('button', { name: 'Tick 37', exact: true })).toHaveAttribute('aria-current', 'true')
  await panel(page).getByRole('button', { name: '5 分钟', exact: true }).click()
  await expect(trigger(page)).toHaveAttribute('aria-label', '时间框架：5m')
  await openPanelFor(page)
  await tick.getByRole('button', { name: '删除 Tick 37' }).click()
  await expect(tick.getByRole('button', { name: 'Tick 37', exact: true })).toHaveCount(0)
  await expect(panel(page)).toBeVisible()

  // Reversal：多一个回撤。
  await panel(page).getByRole('button', { name: '添加自定义…' }).click()
  await dialog.getByRole('combobox', { name: '类型' }).click()
  await page.getByRole('option', { name: 'Reversal', exact: true }).click()
  await dialog.getByRole('spinbutton', { name: 'Probe' }).fill('20')
  await dialog.getByRole('spinbutton', { name: '回撤 Value' }).fill('8')
  await dialog.getByRole('button', { name: '添加', exact: true }).click()
  await openPanelFor(page)
  await expect(section(page, 'Reversal').getByRole('button', { name: 'Reversal 20/8', exact: true })).toBeVisible()
})

test('添加自定义周期：不合法的、列表里已有的不能添加，写明原因', async ({ page }) => {
  await openChart(page)
  await openPanelFor(page)
  await panel(page).getByRole('button', { name: '添加自定义…' }).click()
  const dialog = page.getByRole('dialog', { name: '添加自定义周期' })
  await pickKind(page, 'Tick')
  const add = dialog.getByRole('button', { name: '添加', exact: true })
  const size = dialog.getByRole('spinbutton', { name: '大小' })
  // 刚打开：默认是 Tick 500，预设里已经有，所以不能添加；但还没改数字，不报错，只提示。
  await expect(dialog.getByRole('status')).toHaveText('填一个大小，加进「Tick」一节')
  await expect(add).toBeDisabled()
  // 自己填了预设里已有的，才说「已经有」。
  await size.fill('1000')
  await expect(dialog.getByRole('status')).toHaveText('列表里已经有 Tick 1000')
  await expect(add).toBeDisabled()
  await size.fill('37.5')
  await expect(dialog.getByRole('status')).toHaveText(/Tick 的大小要 1–1,000,000 的整数/)
  await expect(add).toBeDisabled()
  await size.fill('0')
  await expect(add).toBeDisabled()
  await size.fill('37')
  await expect(add).toBeEnabled()
  await dialog.getByRole('button', { name: '取消' }).click()
  await expect(dialog).toBeHidden()
  // 取消了就没有加。
  await openPanelFor(page)
  await expect(panel(page).getByRole('button', { name: 'Tick 37', exact: true })).toHaveCount(0)
})

test('预设的 45 秒：点一行，按钮写 S45，图上相邻两根相差 45 秒（从当日 0 点起按 45 秒对齐）', async ({ page }) => {
  await openChart(page)
  await openPanelFor(page)
  await section(page, '秒').getByRole('button', { name: '45 秒', exact: true }).click()
  await expect(trigger(page)).toHaveAttribute('aria-label', '时间框架：45s')
  await expectBarsEvery(page, 45_000)
})

test('预设的 3 小时：点一行，按钮写 H3，图换成 3 小时柱', async ({ page }) => {
  await openChart(page)
  await openPanelFor(page)
  await section(page, '小时').getByRole('button', { name: '3 小时', exact: true }).click()
  await expect(trigger(page)).toHaveAttribute('aria-label', '时间框架：3h')
  await expectBarsEvery(page, 3 * 3_600_000)
})

test('添加自定义周期：7 分钟出现在「分钟」一节并能选中，图按 7 分钟出柱，删掉后从面板消失、收藏也去掉', async ({
  page,
}) => {
  await openChart(page)
  await openPanelFor(page)
  await expect(section(page, '分钟').getByRole('button', { name: '7 分钟', exact: true })).toHaveCount(0)
  await panel(page).getByRole('button', { name: '添加自定义…' }).click()
  const dialog = page.getByRole('dialog', { name: '添加自定义周期' })
  // 类型下拉先列时间柱的单位，默认是分钟。
  await expect(dialog.getByRole('combobox', { name: '类型' })).toHaveText('分钟')
  await dialog.getByRole('spinbutton', { name: '数字' }).fill('7')
  await expect(dialog.getByRole('status')).toHaveText('会加进「分钟」一节：7 分钟')
  await dialog.getByRole('button', { name: '添加', exact: true }).click()
  await expect(dialog).toBeHidden()

  await openPanelFor(page)
  const minutes = section(page, '分钟')
  await expect(minutes.getByRole('button', { name: '7 分钟', exact: true })).toBeVisible()
  await expect(minutes.getByRole('button', { name: '删除 7 分钟' })).toBeVisible()
  // 预设行没有删除图标：只有这一个自定义。
  await expect(panel(page).getByRole('button', { name: /^删除 / })).toHaveCount(1)
  await minutes.getByRole('button', { name: '7 分钟', exact: true }).click()
  await expect(trigger(page)).toHaveAttribute('aria-label', '时间框架：7m')
  expect(await settingsNow(page)).toMatchObject({ barType: 'time', timeframe: 'M7' })
  await expectBarsEvery(page, 7 * 60_000)

  // 收藏它：工具条上出现 M7；删掉自定义后收藏也去掉。先切走（选着的时候删，它还会留在面板里）。
  await openPanelFor(page)
  await minutes.getByRole('button', { name: '收藏 7 分钟' }).click()
  await expect(favorites(page).getByRole('button', { name: '7m' })).toBeVisible()
  await minutes.getByRole('button', { name: '5 分钟', exact: true }).click()
  await expect(trigger(page)).toHaveAttribute('aria-label', '时间框架：5m')
  await openPanelFor(page)
  await minutes.getByRole('button', { name: '删除 7 分钟' }).click()
  await expect(minutes.getByRole('button', { name: '7 分钟', exact: true })).toHaveCount(0)
  await expect(panel(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(favorites(page).getByRole('button', { name: '7m' })).toHaveCount(0)
})

test('添加自定义周期：3 小时（预设）已经有；5 日、2 周、5 月、7 秒各进自己的节，选中后图按它出柱', async ({ page }) => {
  await openChart(page)
  const add = async (unit: string, n: string) => {
    await openPanelFor(page)
    await panel(page).getByRole('button', { name: '添加自定义…' }).click()
    const dialog = page.getByRole('dialog', { name: '添加自定义周期' })
    await pickKind(page, unit)
    await dialog.getByRole('spinbutton', { name: '数字' }).fill(n)
    return dialog
  }
  const dialog = await add('小时', '3')
  await expect(dialog.getByRole('status')).toHaveText('列表里已经有 3 小时')
  await expect(dialog.getByRole('button', { name: '添加', exact: true })).toBeDisabled()
  await dialog.getByRole('button', { name: '取消' }).click()

  for (const [unit, n, name, group] of [
    ['秒', '7', '7 秒', '秒'],
    ['日', '5', '5 日', '日以上'],
    ['周', '2', '2 周', '日以上'],
    ['月', '5', '5 月', '日以上'],
  ] as const) {
    const form = await add(unit, n)
    await expect(form.getByRole('status')).toHaveText(`会加进「${group}」一节：${name}`)
    await form.getByRole('button', { name: '添加', exact: true }).click()
    await expect(form).toBeHidden()
    await openPanelFor(page)
    await expect(section(page, group).getByRole('button', { name, exact: true })).toBeVisible()
    await expect(section(page, group).getByRole('button', { name: `删除 ${name}` })).toBeVisible()
    await page.keyboard.press('Escape')
  }
  await openPanelFor(page)
  await section(page, '秒').getByRole('button', { name: '7 秒', exact: true }).click()
  await expect(trigger(page)).toHaveAttribute('aria-label', '时间框架：7s')
  await expectBarsEvery(page, 7_000)
  await openPanelFor(page)
  await section(page, '日以上').getByRole('button', { name: '5 日', exact: true }).click()
  await expect(trigger(page)).toHaveAttribute('aria-label', '时间框架：5D')
  await expectBarsEvery(page, 5 * 86_400_000)
})

test('添加自定义周期：等价写法并成同一个（60 分钟就是 1 小时），已经有的、超上限的、不是正整数的都不能加，写明原因', async ({
  page,
}) => {
  await openChart(page)
  await openPanelFor(page)
  await panel(page).getByRole('button', { name: '添加自定义…' }).click()
  const dialog = page.getByRole('dialog', { name: '添加自定义周期' })
  const status = dialog.getByRole('status')
  const add = dialog.getByRole('button', { name: '添加', exact: true })
  const number = dialog.getByRole('spinbutton', { name: '数字' })
  // 刚打开：默认 1 分钟，列表里有，但还没改数字，不报错只提示。
  await expect(status).toHaveText('填一个数字，加进「对应」一节')
  await expect(add).toBeDisabled()
  // 60 分钟 = 1 小时，列表里已经有。
  await number.fill('60')
  await expect(status).toHaveText('列表里已经有 1 小时')
  await expect(add).toBeDisabled()
  // 1440 分钟 = 1 日。
  await number.fill('1440')
  await expect(status).toHaveText('列表里已经有 1 日')
  // 超上限、小数、0。
  await number.fill('1441')
  await expect(status).toHaveText('分钟最多 1439，更长的换大一点的单位')
  await expect(add).toBeDisabled()
  await number.fill('7.5')
  await expect(status).toHaveText('分钟要填正整数')
  await number.fill('0')
  await expect(add).toBeDisabled()
  // 300 分钟并成 5 小时，加进「小时」一节；再加一次 300 分钟是重复。
  await number.fill('300')
  await expect(status).toHaveText('会加进「小时」一节：5 小时（300 分钟就是 5 小时）')
  await expect(add).toBeEnabled()
  await add.click()
  await openPanelFor(page)
  await expect(section(page, '小时').getByRole('button', { name: '5 小时', exact: true })).toBeVisible()
  await expect(section(page, '分钟').getByRole('button', { name: /300 分钟/ })).toHaveCount(0)
  await panel(page).getByRole('button', { name: '添加自定义…' }).click()
  await number.fill('300')
  await expect(status).toHaveText('列表里已经有 5 小时')
  await expect(add).toBeDisabled()
  // 别的单位的上限。
  await dialog.getByRole('combobox', { name: '类型' }).click()
  await page.getByRole('option', { name: '秒', exact: true }).click()
  await number.fill('3541')
  await expect(status).toHaveText('秒最多 59，更长的换大一点的单位')
  await dialog.getByRole('combobox', { name: '类型' }).click()
  await page.getByRole('option', { name: '周', exact: true }).click()
  await number.fill('53')
  await expect(status).toHaveText('周最多 52，更长的换大一点的单位')
  await number.fill('52')
  await expect(add).toBeEnabled()
})

test('折叠「分钟」节，关掉再打开仍是折叠的；再点展开', async ({ page }) => {
  await openChart(page)
  await openPanelFor(page)
  const head = panel(page).getByRole('button', { name: '分钟', exact: true })
  await expect(head).toHaveAttribute('aria-expanded', 'true')
  await expect(panel(page).getByRole('button', { name: '15 分钟', exact: true })).toBeVisible()
  await head.click()
  await expect(head).toHaveAttribute('aria-expanded', 'false')
  await expect(panel(page).getByRole('button', { name: '15 分钟', exact: true })).toBeHidden()
  // 别的节不受影响。
  await expect(panel(page).getByRole('button', { name: '1 小时', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(panel(page)).toBeHidden()
  await openPanelFor(page)
  await expect(panel(page).getByRole('button', { name: '分钟', exact: true })).toHaveAttribute('aria-expanded', 'false')
  await expect(panel(page).getByRole('button', { name: '15 分钟', exact: true })).toBeHidden()
  await panel(page).getByRole('button', { name: '分钟', exact: true }).click()
  await expect(panel(page).getByRole('button', { name: '15 分钟', exact: true })).toBeVisible()
})

test('键盘：打开时焦点在当前行，↑ ↓ 在行间走，Enter 选中，Esc 关；星和删除图标用 Tab 到', async ({ page }) => {
  await openChart(page, { timeframe: 'M15' })
  await trigger(page).focus()
  await page.keyboard.press('Enter')
  await expect(panel(page)).toBeVisible()
  const current = panel(page).getByRole('button', { name: '15 分钟', exact: true })
  await expect(current).toBeFocused()
  await expect(current).toHaveAttribute('aria-current', 'true')
  await page.keyboard.press('ArrowDown')
  await expect(panel(page).getByRole('button', { name: '30 分钟', exact: true })).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await expect(panel(page).getByRole('button', { name: '10 分钟', exact: true })).toBeFocused()
  // Tab 先到这一行的星。
  await page.keyboard.press('Tab')
  await expect(panel(page).getByRole('button', { name: '收藏 10 分钟', exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(favorites(page).getByRole('button', { name: '10m' })).toBeVisible()
  await expect(panel(page)).toBeVisible()
  await expect(trigger(page)).toHaveAttribute('aria-label', '时间框架：15m')
  // 从星上按 ↓，到下一行的主按钮。
  await page.keyboard.press('ArrowDown')
  await expect(panel(page).getByRole('button', { name: '15 分钟', exact: true })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(panel(page)).toBeHidden()
  await expect(trigger(page)).toHaveAttribute('aria-label', '时间框架：30m')
  await expect(trigger(page)).toBeFocused()
  // Esc 关。
  await page.keyboard.press('Enter')
  await expect(panel(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(panel(page)).toBeHidden()
  // Home / End 到头尾；节头也在 ↑ ↓ 的路上。
  await page.keyboard.press('Enter')
  await expect(panel(page).getByRole('button', { name: '30 分钟', exact: true })).toBeFocused()
  await page.keyboard.press('Home')
  await expect(panel(page).getByRole('button', { name: '添加自定义…' })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(panel(page).getByRole('button', { name: '秒', exact: true })).toBeFocused()
  await page.keyboard.press('End')
  await expect(panel(page).getByRole('button', { name: '点数图 1000/3', exact: true })).toBeFocused()
})

test('加载天数：从逐笔建柱时出现，改了立刻生效；接数据源 K 线的时间柱上不出现', async ({ page }) => {
  await openChart(page)
  await openPanelFor(page)
  await expect(panel(page).getByRole('spinbutton', { name: '加载天数' })).toHaveCount(0)
  await panel(page).getByRole('button', { name: '范围图 1000', exact: true }).click()
  await openPanelFor(page)
  const days = panel(page).getByRole('spinbutton', { name: '加载天数' })
  await expect(days).toHaveValue('1')
  await days.focus()
  await page.keyboard.press('ArrowUp')
  await expect(days).toHaveValue('2')
  expect(await settingsNow(page)).toMatchObject({ loadDays: 2 })
  // 回到 5 分钟（接 K 线）：不出现。
  await panel(page).getByRole('button', { name: '5 分钟', exact: true }).click()
  await openPanelFor(page)
  await expect(panel(page).getByRole('spinbutton', { name: '加载天数' })).toHaveCount(0)
})

test('足迹图型让时间柱也从逐笔建：加载天数在 5 分钟上也出现', async ({ page }) => {
  await openChart(page, { chartType: 'footprint' })
  await openPanelFor(page)
  await expect(panel(page).getByRole('spinbutton', { name: '加载天数' })).toBeVisible()
})

test('窄到周期按钮进了 ⋮：同一块面板在对话框里，照样能选', async ({ page }) => {
  await openChart(page, {}, 300)
  await expect(trigger(page)).toBeHidden()
  await page.getByRole('button', { name: '更多工具' }).click()
  await page.getByRole('menuitem', { name: '时间框架：5m…' }).click()
  const dialog = page.getByRole('dialog', { name: '时间框架' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Volume 300', exact: true }).click()
  await expect(dialog).toBeHidden()
  expect(await settingsNow(page)).toMatchObject({ barType: 'volume', barSize: 300 })
})
