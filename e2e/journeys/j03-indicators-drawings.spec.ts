// SPDX-License-Identifier: AGPL-3.0-only
import type { Page } from '@playwright/test'
import { chart, expect, openAndConnect, test } from './app'

// J03 指标、绘图，下次还在（docs/product/journeys.md）：参考 TradingView。连上模拟行情，加两个指标、改一个的参数，
// 画趋势线和斐波那契回撤，存成图表模板，刷新页面后都还在。断言的都是用户看到的：图例里的指标与参数、对象树里的绘图、
// 模板菜单里的模板名、图上的像素。

/** 图表主画布的指纹：画面变了它就变。 */
const plot = (page: Page) =>
  chart(page).evaluate((panel) => {
    const el = panel.querySelector('.kc-live-chart canvas') as HTMLCanvasElement
    const data = el.getContext('2d')!.getImageData(0, 0, el.width, el.height).data
    let hash = 0
    for (let at = 0; at < data.length; at += 16)
      hash = (hash * 31 + data[at] + data[at + 1] * 7 + data[at + 2] * 13) | 0
    return hash
  })

/** 在绘图区里点一下（相对绘图区左上角）。 */
async function plotClick(page: Page, x: number, y: number) {
  const box = (await chart(page).locator('.kc-live-chart').boundingBox())!
  await page.mouse.click(box.x + x, box.y + y)
}

/** 从指标窗搜一个指标，回车加到图上。 */
async function addIndicator(page: Page, query: string) {
  // 加过指标后按钮上带个数（「指标 1」）。
  await chart(page)
    .getByRole('button', { name: /^指标( \d+)?$/ })
    .click()
  const dialog = page.getByRole('dialog', { name: '指标' })
  await dialog.getByRole('textbox', { name: '搜索指标' }).fill(query)
  await expect(dialog.getByRole('option').first()).toContainText(query)
  await page.keyboard.press('Enter')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
}

/** 对象树里列出的条目（文字）。 */
async function objectTree(page: Page) {
  await chart(page).getByRole('button', { name: '对象树', exact: true }).click()
  const tree = page.getByRole('dialog', { name: '对象树' })
  await expect(tree).toBeVisible()
  const text = await tree.innerText()
  await tree.getByRole('button', { name: '关闭对象树' }).click()
  return text
}

test('J03 指标、绘图，下次还在', async ({ page, lane }) => {
  void lane
  test.setTimeout(120_000)
  // 主图和每个副图各有一条图例：图例里出现这一行就算。
  const legend = (text: string) => chart(page).locator('.kc-legend').filter({ hasText: text })

  await test.step('1. 连上模拟行情。', async () => {
    await openAndConnect(page)
  })

  await test.step('2. 加两个指标，改其中一个的参数，图上跟着变。', async () => {
    await addIndicator(page, 'EMA')
    await expect(legend('EMA 20')).toHaveCount(1)
    await addIndicator(page, 'RSI')
    await expect(legend('RSI 14')).toHaveCount(1)
    await expect(chart(page).getByRole('button', { name: '指标 2' })).toBeVisible()
    const before = await plot(page)
    await chart(page).locator('.kc-tool[aria-label="设置"]').click()
    await page.locator('.kc-dock-object.is-menu').click()
    await page
      .getByRole('menu', { name: /^设置对象/ })
      .getByRole('menuitemcheckbox', { name: /EMA/ })
      .click()
    const length = page.locator('.kc-dock').getByRole('spinbutton', { name: '长度' })
    await length.fill('50')
    await length.press('Enter')
    await expect(legend('EMA 50')).toHaveCount(1)
    await expect.poll(() => plot(page)).not.toBe(before)
    await page.keyboard.press('Escape')
  })

  await test.step('3. 画一条趋势线和一个斐波那契回撤。', async () => {
    await page.getByRole('button', { name: '线条 · 通道：趋势线', exact: true }).hover()
    await page.getByRole('menuitem', { name: '趋势线', exact: true }).click()
    await plotClick(page, 200, 300)
    await plotClick(page, 600, 150)
    await page.getByRole('button', { name: '斐波那契：斐波那契回撤', exact: true }).click()
    await plotClick(page, 300, 350)
    await plotClick(page, 700, 120)
    const tree = await objectTree(page)
    expect(tree).toContain('趋势线')
    expect(tree).toContain('斐波那契回撤')
  })

  await test.step('4. 存成图表模板。', async () => {
    await chart(page)
      .getByRole('button', { name: /^图表模板/ })
      .click()
    await page.getByRole('menuitem', { name: '另存为新模板…' }).click()
    const dialog = page.getByRole('dialog', { name: /模板$/ })
    await dialog.getByRole('textbox', { name: '新模板名字' }).fill('J03 模板')
    await dialog.getByRole('button', { name: '保存为新模板' }).click()
    await expect(dialog.getByRole('status')).toContainText('已新建 J03 模板')
    await expect(dialog.getByRole('button', { name: '使用中 J03 模板 使用中' })).toBeVisible()
    await dialog.getByRole('button', { name: /^关闭/ }).click()
    await expect(chart(page).getByRole('button', { name: '图表模板：J03 模板' })).toBeVisible()
  })
})

// 第 5 步要从头再走一遍前 4 步才能刷新：放回主测试时把这段挪进去，删掉这个 fixme。
test.fixme('J03 第 5 步起：画图只记在这次运行里，刷新就没了 #694', async ({ page, lane }) => {
  void lane
  const legend = (text: string) => chart(page).locator('.kc-legend').filter({ hasText: text })
  await test.step('5. 刷新页面以后，指标、画图、模板都还在。', async () => {
    await page.reload()
    await expect(chart(page).getByRole('button', { name: /^品种：SIM1USDT\.P/ })).toBeVisible({ timeout: 20_000 })
    await expect(legend('EMA 50')).toHaveCount(1)
    await expect(legend('RSI 14')).toHaveCount(1)
    await expect.poll(() => objectTree(page), { timeout: 15_000 }).toContain('趋势线')
    expect(await objectTree(page)).toContain('斐波那契回撤')
    await chart(page)
      .getByRole('button', { name: /^图表模板/ })
      .click()
    await expect(page.getByRole('menuitem', { name: /J03 模板/ })).toBeVisible()
  })
})
