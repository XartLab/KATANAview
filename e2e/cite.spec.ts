// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { FIXED_TIME, openPanel, setTime } from './support'

// 来源角标（#1069）：分析组件里 Headline、Readout 的 cite，和对话里 Agent 写的脚注。接服务测试车道里的模拟数据集 sim.movers
// （非官方，名字 Simulated movers），时间固定在 2026-10-08 03:00 UTC，asOf 就是这一刻。
// 「打开原表」在应用里由控制器的 placePanel 做，测试台只记下请求（placedPanels）；请求里的定义再拿去开一个面板，看表里有行。

const MOVERS = { call: 'query', args: { dataset: 'sim.movers', params: { count: 3 } } }
const cited = {
  title: '领涨',
  components: [
    { id: 'root', component: 'Column', children: ['headline', 'last'] },
    {
      id: 'headline',
      component: 'Headline',
      parts: ['领涨的是 ', { value: { call: 'field', args: { table: MOVERS, column: 'symbol' } }, format: 'text' }],
      cite: true,
    },
    {
      id: 'last',
      component: 'Readout',
      label: '领涨价',
      format: 'price',
      value: { call: 'field', args: { table: MOVERS, column: 'last' } },
      cite: true,
    },
  ],
}

const placed = (page: Page) => page.evaluate(() => window.panelHarness.placedPanels)

test('cite-analysis', async ({ page }) => {
  await openPanel(page, {
    kind: 'analysis',
    symbol: null,
    width: 560,
    height: 260,
    settings: { definition: JSON.stringify(cited) },
  })
  // 用户看到的：每个带 cite 的组件旁一枚药丸，20px 高、有宽度，写来源名，前面一盏琥珀灯（模拟数据集不是官方）。
  const pills = page.locator('.kc-an .k-cite')
  await expect(pills).toHaveCount(2)
  const box = (await pills.first().boundingBox())!
  expect(box.width).toBeGreaterThan(40)
  expect(box.height).toBeCloseTo(20, 0)
  await expect(pills.first()).toContainText('Simulated movers')
  const led = pills.first().locator('.k-led')
  await expect(led).toHaveClass(/warn/)
  expect((await led.boundingBox())!.width).toBeGreaterThan(0)
  expect(await led.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)')

  // 点开：来源名、提供方、非官方、数据时点（就是这一刻）、字段。
  await pills.nth(1).click()
  const pop = page.locator('.k-cite-pop')
  await expect(pop).toBeVisible()
  await expect(pop).toContainText('Simulated movers')
  await expect(pop).toContainText('非官方')
  await expect(pop.locator('.k-lcd').filter({ hasText: '数据时点' })).toContainText('2026-10-08 03:00:00')
  await expect(pop.locator('.k-lcd').filter({ hasText: '可得时点' })).toContainText('2026-10-08 03:00:00')
  await expect(pop.locator('.k-cite-fields li')).toHaveText(['Symbol', 'Name', 'Last', 'Change'])
  await expect(pop.locator('a')).toHaveCount(0)
  // 读数行右边留出跟左边一样的内边距：LCD 窗不贴弹层的右边框。
  const popBox = (await pop.boundingBox())!
  for (const lcd of await pop.locator('.k-lcd').all()) {
    const box = (await lcd.boundingBox())!
    expect(box.x - popBox.x).toBeGreaterThanOrEqual(8)
    expect(popBox.x + popBox.width - (box.x + box.width)).toBeGreaterThanOrEqual(8)
  }

  // 打开原表：请求在这个面板旁边开一个只含这张表的分析组件面板，同一个数据集、同一份参数。
  await pop.getByRole('button', { name: '打开原表' }).click()
  await expect(pop).toBeHidden()
  const [request] = await placed(page)
  expect(request).toMatchObject({ kind: 'analysis', beside: expect.any(String) })
  const definition = JSON.parse(String(request.settings.definition))
  expect(definition.components).toEqual([{ id: 'root', component: 'Table', rows: MOVERS }])

  // 那份定义开出来：表里有行。
  await openPanel(page, {
    kind: 'analysis',
    symbol: null,
    width: 560,
    height: 220,
    settings: { definition: JSON.stringify(definition) },
  })
  await expect(page.locator('.kc-an-table tbody tr')).toHaveCount(3)
  await expect(page.locator('.kc-an-table thead th')).toHaveText(['Symbol', 'Name', 'Last', 'Change'])
})

test('cite-hover-preview', async ({ page }) => {
  // 悬停预览（#1861）：指针停在药丸上约 300 毫秒弹出来源卡，不抢焦点；移开约 150 毫秒后收；点一下钉住，移开也不收。
  await openPanel(page, {
    kind: 'analysis',
    symbol: null,
    width: 560,
    height: 260,
    settings: { definition: JSON.stringify(cited) },
  })
  const pill = page.locator('.kc-an .k-cite').nth(1)
  const pop = page.locator('.k-cite-pop')
  await expect(pop).toHaveCount(0)
  const started = Date.now()
  await pill.hover()
  await expect(pop).toBeVisible()
  expect(Date.now() - started, '悬停到弹出约 300 毫秒').toBeGreaterThanOrEqual(280)
  await expect(pop).toContainText('Simulated movers')
  await expect(pill, '悬停开的不抢焦点').not.toBeFocused()
  await page.mouse.move(2, 2)
  await expect(pop).toHaveCount(0, { timeout: 3000 })
  // 点一下：悬停开着时点钉住，之后移开不收；再点一下才收。
  await pill.hover()
  await expect(pop).toBeVisible()
  await pill.click()
  await page.mouse.move(2, 2)
  // 关闭延迟 150 毫秒：等过它再看，钉住的还开着。
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 500)))
  await expect(pop).toBeVisible()
})

test('cite-analysis-follows-refresh', async ({ page }) => {
  // 数据集定时刷新（5 秒）：时间往后拨一分钟，读数换了，角标里的数据时点跟着换成同一次取数的时刻。
  await openPanel(page, {
    kind: 'analysis',
    symbol: null,
    width: 560,
    height: 260,
    settings: { definition: JSON.stringify(cited) },
  })
  const value = page.locator('.kc-an-readout-value')
  await expect(value).not.toHaveText('—')
  const before = (await value.textContent())!
  await setTime(page, FIXED_TIME + 60_000)
  await expect(value).not.toHaveText(before, { timeout: 15_000 })
  await page.locator('.kc-an .k-cite').nth(1).click()
  await expect(page.locator('.k-cite-pop .k-lcd').filter({ hasText: '数据时点' })).toContainText('2026-10-08 03:01:00')
})

test('cite-reply-footnotes', async ({ page }) => {
  // 对话里 Agent 写的脚注：认得的数据集和外部来源各画一枚角标，写错的数据集不画并报原因；外部来源没有「打开原表」。
  await page.addInitScript(
    (agent) => {
      Object.assign(window, { harnessAgent: agent })
    },
    { connected: 'sim', url: 'http://127.0.0.1:47331' },
  )
  await openPanel(page, { kind: 'aliceSession', symbol: null, width: 560, height: 520 })
  await page.getByRole('textbox', { name: '给 Agent 的话' }).fill('这些数的来源是什么')
  await page.keyboard.press('Enter')
  const text = page.locator('.kc-chat-text').last()
  await expect(text.locator('.k-cite')).toHaveCount(2, { timeout: 10_000 })
  await expect(page.locator('.kc-chat-status')).toContainText('[^dataset:cn.notReal] 没有画')
  // 角标在句子里（行内），不是另起一行。
  const pill = text.locator('.k-cite').first()
  await expect(pill).toContainText('Simulated movers')
  expect(await pill.evaluate((el) => getComputedStyle(el).display)).toBe('inline-flex')
  expect((await pill.boundingBox())!.height).toBeCloseTo(20, 0)

  await pill.click()
  await expect(page.locator('.k-cite-pop')).toContainText('回复里的脚注不带时点与参数')
  await page.locator('.k-cite-pop').getByRole('button', { name: '打开原表' }).click()
  const [request] = await placed(page)
  expect(JSON.parse(String(request.settings.definition)).components[0].rows).toEqual({
    call: 'query',
    args: { dataset: 'sim.movers' },
  })

  const external = text.locator('.k-cite.is-external')
  await expect(external).toContainText('某财经早报')
  await external.click()
  await expect(page.locator('.k-cite-pop[data-state="open"]')).toContainText('不是平台数据')
  await expect(page.locator('.k-cite-pop[data-state="open"]').getByRole('button', { name: '打开原表' })).toHaveCount(0)
  await expect(page.locator('.k-cite-pop a')).toHaveCount(0)
})
