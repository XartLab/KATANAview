// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { count, near, openChart, steady } from './chart-pixels'

// 谐波与形态（#685，对齐表第 3 节 3.40–3.45）：从绘图栏「形态 · 艾略特」拿起工具，按点数在图上落点画出来。
// 看用户看到的：画之前与画之后数工具颜色的像素（TradingView 出厂样式，specs.ts），多出来的是折线；
// XABCD 的比值写在白字的标签里，标签所在的地方多出了白色像素。删掉之后都回到画之前。

async function plotClick(page: Page, x: number, y: number) {
  const box = (await page.locator('.kc-live-chart').boundingBox())!
  await page.mouse.click(box.x + x, box.y + y)
  await steady(page)
}

const WHITE = near('#ffffff', true)

const PATTERNS = [
  { tool: 'XABCD 形态', color: '#2962ff', ys: [260, 100, 200, 140, 250] },
  { tool: 'Cypher（赛福）谐波形态', color: '#2962ff', ys: [260, 140, 200, 90, 230] },
  { tool: '头肩形态', color: '#089981', ys: [260, 160, 220, 100, 220, 160, 260] },
  { tool: 'ABCD 形态', color: '#089981', ys: [260, 120, 200, 80] },
  { tool: '三角形态', color: '#673ab7', ys: [260, 100, 230, 140] },
  { tool: '三驱形态', color: '#673ab7', ys: [260, 200, 230, 160, 190, 120, 150] },
]

for (const { tool, color, ys } of PATTERNS) {
  test(`chart-pattern ${tool}`, async ({ page }) => {
    await openChart(page, { showDrawingRail: true })
    const line = near(color, true)
    const lineBefore = await count(page, 0, null, line)
    const whiteBefore = await count(page, 0, null, WHITE)

    await page.getByRole('button', { name: /^形态 · 艾略特：/ }).hover()
    await page.getByRole('menuitem', { name: tool, exact: true }).click()
    await expect(page.getByRole('menu')).toHaveCount(0)
    // 点在 x = 60 到 460 之间均匀摆开
    const step = 400 / (ys.length - 1)
    for (const [i, y] of ys.entries()) await plotClick(page, 60 + i * step, y)
    await expect(page.locator('.kc-chart-armed')).toHaveCount(0)

    // 折线：每段至少一两百像素长，多出的工具色像素远超几十个
    expect((await count(page, 0, null, line)) - lineBefore).toBeGreaterThan(300)
    // 比值与点名写在白字标签里（三驱只写比值）
    expect((await count(page, 0, null, WHITE)) - whiteBefore).toBeGreaterThan(8)

    await page.locator('.kc-chart-plot').focus()
    await page.keyboard.press('Delete')
    await steady(page)
    expect(await count(page, 0, null, line)).toBeLessThanOrEqual(lineBefore + 20)
  })
}
