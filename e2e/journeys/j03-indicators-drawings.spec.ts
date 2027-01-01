// SPDX-License-Identifier: AGPL-3.0-only
import type { Page } from '@playwright/test'
import { chart, chartBar, clickChartTool, expect, openAndConnect, test } from './app'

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

/**
 * 图上某个颜色的水平线（页面坐标，每条一个点：画布中间、线的 y）：数画布上「这个颜色占了一行里至少两成宽」的行，挨着的几行算一条（线宽不止一像素）。
 * 虚线、点线也占得到两成（点线最稀：一格点加三格缝，约 25%）。颜色按 ±8 认，抗锯齿的边不算。
 */
const linesOfColor = (page: Page, rgb: [number, number, number]) =>
  chart(page).evaluate((panel, [r, g, b]) => {
    const found: { x: number; y: number }[] = []
    for (const el of panel.querySelectorAll<HTMLCanvasElement>('.kc-live-chart canvas')) {
      const data = el.getContext('2d')?.getImageData(0, 0, el.width, el.height).data
      if (!data) continue
      const box = el.getBoundingClientRect()
      let previous = false
      for (let y = 0; y < el.height; y++) {
        let hits = 0
        for (let x = 0; x < el.width; x++) {
          const at = (y * el.width + x) * 4
          if (Math.abs(data[at] - r) <= 8 && Math.abs(data[at + 1] - g) <= 8 && Math.abs(data[at + 2] - b) <= 8) hits++
        }
        const row = hits >= el.width * 0.2
        if (row && !previous)
          found.push({ x: box.left + box.width / 2, y: box.top + ((y + 0.5) * box.height) / el.height })
        previous = row
      }
    }
    return found
  }, rgb)

/** 在绘图区里点一下（相对绘图区左上角）。 */
async function plotClick(page: Page, x: number, y: number) {
  await chart(page).locator('.kc-live-chart').click({ position: { x, y } })
}

/** 从指标窗搜一个指标，回车加到图上。 */
async function addIndicator(page: Page, query: string) {
  // 加过指标后按钮上带个数（「指标 1」）。
  await chartBar(page)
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
  // 工具条窄了「对象树」会收进「更多工具」，走用户的真实路径。
  await clickChartTool(page, '对象树')
  const tree = page.getByRole('dialog', { name: '对象树' })
  await expect(tree).toBeVisible()
  const text = await tree.innerText()
  await tree.getByRole('button', { name: '关闭对象树' }).click()
  return text
}

test('J03 再点同一张图的设置按钮关闭弹层（#3838）', async ({ page, lane: _lane }) => {
  await page.setViewportSize({ width: 1746, height: 866 })
  await openAndConnect(page)
  const gear = chartBar(page).locator('[data-tool="settings"] button')
  const close = page.getByRole('button', { name: '关闭设置', exact: true })
  await gear.click()
  await expect(close).toBeVisible()
  const panel = page.locator('[data-slot="popover-content"]:has(.kc-dock)')
  await panel.getByRole('tab', { name: '价格轴', exact: true }).click()
  const exit = await panel.evaluateHandle((el) => {
    const result = { tab: '' }
    el.addEventListener('animationstart', (event) => {
      if (event instanceof AnimationEvent && event.target === el && event.animationName === 'kc-pop-out') {
        result.tab = el.querySelector('[role="tab"][aria-selected="true"]')?.textContent ?? ''
      }
    })
    return result
  })
  await gear.click()
  await expect(close).toBeHidden()
  expect((await exit.jsonValue()).tab).toContain('价格轴')
  await exit.dispose()
  await expect(gear).toBeFocused()
})

test('J03 指标、绘图，下次还在', async ({ page, lane: _lane }) => {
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
    await expect(chartBar(page).getByRole('button', { name: '指标 2' })).toBeVisible()
    const before = await plot(page)
    await clickChartTool(page, /^设置(?:…|$)/)
    await page.locator('.kc-dock-object.is-menu').click()
    await page
      .getByRole('menu', { name: /^设置对象/ })
      .getByRole('menuitemcheckbox', { name: /EMA/ })
      .click()
    const length = page.locator('.kc-dock').getByRole('spinbutton', { name: '长度', exact: true })
    await length.fill('50')
    await length.press('Enter')
    await expect(legend('EMA 50')).toHaveCount(1)
    await expect.poll(() => plot(page)).not.toBe(before)
    await page.getByRole('button', { name: '关闭设置', exact: true }).click()
    await expect(length).toBeHidden()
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
    await clickChartTool(page, /^图表模板/)
    await page.getByRole('menuitem', { name: '另存为新模板…' }).click()
    const dialog = page.getByRole('dialog', { name: /模板$/ })
    await dialog.getByRole('textbox', { name: '新模板名字' }).fill('J03 模板')
    await dialog.getByRole('button', { name: '保存为新模板' }).click()
    await expect(dialog.getByRole('status')).toContainText('已新建 J03 模板')
    await expect(dialog.getByRole('button', { name: '使用中 J03 模板 使用中' })).toBeVisible()
    await dialog.getByRole('button', { name: /^关闭/ }).click()
  })
  await test.step('5. 刷新页面以后，指标、画图、模板都还在。', async () => {
    await page.reload()
    await expect(chartBar(page).getByRole('button', { name: /^品种：SIM1USDT-PERP\.SIM/ })).toBeVisible({
      timeout: 20_000,
    })
    await expect(legend('EMA 50')).toHaveCount(1)
    await expect(legend('RSI 14')).toHaveCount(1)
    await expect.poll(() => objectTree(page), { timeout: 15_000 }).toContain('趋势线')
    expect(await objectTree(page)).toContain('斐波那契回撤')
    // 图表格收窄后工具条会把「图表模板」收进「更多工具」，走用户实际看到的一条路。
    await page.setViewportSize({ width: 900, height: 900 })
    await chartBar(page).getByRole('button', { name: '更多工具' }).click()
    const more = page.getByRole('menu', { name: '更多工具' })
    await more.getByRole('menuitem', { name: /^图表模板/ }).hover()
    await expect(page.getByRole('menuitemcheckbox', { name: /J03 模板/ })).toBeChecked()
  })

  await test.step('6. 加「关键价位组」指标：默认只画三组，开一组斐波那契，图上多几条线，关掉又没了。', async () => {
    // 颜色是指标里每组的色（key-level-studies.ts）：前高前低 #b5841a、斐波那契 #e0a82e。
    const EXTREME: [number, number, number] = [0xb5, 0x84, 0x1a]
    const FIB: [number, number, number] = [0xe0, 0xa8, 0x2e]
    await addIndicator(page, '关键价位组')
    await expect(legend('价位组')).toHaveCount(1)
    await expect.poll(async () => (await linesOfColor(page, EXTREME)).length).toBeGreaterThan(0)
    expect(await linesOfColor(page, FIB)).toHaveLength(0)
    await clickChartTool(page, /^设置(?:…|$)/)
    await page.locator('.kc-dock-object.is-menu').click()
    await page
      .getByRole('menu', { name: /^设置对象/ })
      .getByRole('menuitemcheckbox', { name: /价位组/ })
      .click()
    const fib = page.locator('.kc-dock').getByRole('switch', { name: '斐波那契' })
    await fib.click()
    await expect(fib).toBeChecked()
    // 斐波那契有 5 条回撤位（0.236 到 0.786），在近 120 根的高低之间；视口只装得下最近一段，落在视口价格范围外的不画，所以是 1 到 5 条。
    await expect.poll(async () => (await linesOfColor(page, FIB)).length).toBeGreaterThan(0)
    expect((await linesOfColor(page, FIB)).length).toBeLessThanOrEqual(5)
    await fib.click()
    await expect(fib).not.toBeChecked()
    await expect.poll(async () => (await linesOfColor(page, FIB)).length).toBe(0)
    await page.getByRole('button', { name: '关闭设置', exact: true }).click()
    await expect(fib).toBeHidden()
  })

  await test.step('7. 右键一条价位线：菜单里有「在标记的价加提醒…」，建出来的提醒就在线的价上；线外右键没有这一项。', async () => {
    const EXTREME: [number, number, number] = [0xb5, 0x84, 0x1a]
    // 先右键一处没有线的地方（画布上方靠边，离所有线都远）：只有通用的「添加提醒」，没有按线挂的那一项。
    const box = (await chart(page).locator('.kc-live-chart').boundingBox())!
    const free = (await linesOfColor(page, EXTREME)).map((item) => item.y)
    let blank = box.y + box.height * 0.5
    while (free.some((y) => Math.abs(y - blank) < 12)) blank += 15
    // 横向取靠右、价轴的左边：价位线有的从极值那一根才起笔，最左边没有线；前面画的趋势线和斐波那契回撤在中间，别点到它们。
    const left = box.x + box.width - 110
    await page.mouse.click(left, blank, { button: 'right' })
    await expect(page.getByRole('menuitem', { name: /^在 .* 添加提醒…/ })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: '在标记的价加提醒…' })).toHaveCount(0)
    await page.keyboard.press('Escape')
    // 线的位置重新量：右键一下以后图表可能重新定过价轴范围，开头量的 y 会过期。
    const [line] = await linesOfColor(page, EXTREME)
    await page.mouse.click(left, line.y, { button: 'right' })
    await page.getByRole('menuitem', { name: '在标记的价加提醒…' }).click()
    const dialog = page.getByRole('dialog', { name: '新建提醒' })
    await expect(dialog).toContainText(/现价 \d/)
    // 价是线的价（取到分的整数），不是鼠标点的那一格：点在线上偏一两个像素，价轴一个像素约几十元，落点价不会正好是整分的线价。
    const price = Number(await dialog.getByRole('spinbutton', { name: '价格' }).inputValue())
    expect(Math.round(price * 100) / 100).toBe(price)
    await dialog
      .getByRole('button', { name: /^(创建提醒|取消)$/ })
      .first()
      .click()
  })
})

test('J03 图表设置居中打开，抓标题栏能拖，拖不出屏幕', async ({ page, lane: _lane }) => {
  await page.setViewportSize({ width: 1746, height: 866 })
  await openAndConnect(page)
  await chartBar(page).locator('[data-tool="settings"] button').click()
  const win = page.locator('.kc-settings-window')
  const box = async () => {
    const { x, y, width, height } = (await win.boundingBox())!
    return { x, y, width, height }
  }
  // 进场是从中心放大的：宽度到位才算停稳，不然起点不准。
  await expect.poll(async () => Math.round((await box()).width)).toBe(750)
  const from = await box()
  expect(Math.abs(from.x + from.width / 2 - 1746 / 2)).toBeLessThan(2)
  expect(Math.abs(from.y + from.height / 2 - 866 / 2)).toBeLessThan(2)

  const grip = { x: from.x + from.width / 2, y: from.y + 20 }
  await page.mouse.move(grip.x, grip.y)
  await page.mouse.down()
  await page.mouse.move(grip.x + 60, grip.y + 40, { steps: 4 })
  await expect.poll(async () => Math.round((await box()).x - from.x)).toBe(60)
  await expect.poll(async () => Math.round((await box()).y - from.y)).toBe(40)
  // 往左上角外面猛拖：标题栏仍在屏幕里。
  await page.mouse.move(0, 0, { steps: 4 })
  await expect.poll(async () => Math.round((await box()).y)).toBe(0)
  expect((await box()).x).toBeGreaterThanOrEqual(0)
  await page.mouse.up()

  await page.keyboard.press('Escape')
  await expect(win).toHaveCount(0)
})
