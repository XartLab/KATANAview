// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'
import { openPanel, SIM1 } from './support'

// 全市场星系（#3129）：测试车道的模拟 A 股全市场快照（模拟目录里的六只 A 股，五个板块各有），2026-10-22（周四，交易日）10:30 北京时间。
// 断言用户看得见的：读数有数；涨跌档下图下答案换成涨跌停最多的板块；点成交额第一只后，换分组时它的选中标记真的挪了位置（同一个点飞过去，没有消失），同组的图表换到它；
// 悬停一团时别的团的像素真的变暗、这一团不变；点「最强三团」第一行，图上真的聚焦那一团（键盘焦点、压暗、读数都换成它）。
// 没连行情时写原因，不画样本。

const BEIJING_1030 = Date.parse('2026-10-22T10:30:00+08:00')

/** 一块屏幕区域的平均「离底色的亮度差」：压暗是往面板底色上盖纱，盖上后这块的点跟底色差得少了。截图在页面里解码，不引图像库。 */
async function contrast(page: Page, box: { x: number; y: number; width: number; height: number }) {
  const png = await page.screenshot({ clip: box })
  return page.evaluate(async (b64) => {
    const image = new Image()
    image.src = `data:image/png;base64,${b64}`
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const g = canvas.getContext('2d')!
    g.drawImage(image, 0, 0)
    const data = g.getImageData(0, 0, image.width, image.height).data
    const luma = (i: number) => 0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!
    // 底色取最暗的那一档（深色主题里底比点暗）；每个像素跟它差多少，取平均。
    let floor = 255
    for (let i = 0; i < data.length; i += 4) floor = Math.min(floor, luma(i))
    let sum = 0
    for (let i = 0; i < data.length; i += 4) sum += luma(i) - floor
    return sum / (data.length / 4)
  }, png.toString('base64'))
}

/** 一团的圈在屏幕上的框（圈的外接框往里缩一半，只取团的中间，不碰邻团与团名）。 */
async function core(ring: Locator) {
  const box = (await ring.boundingBox())!
  return { x: box.x + box.width / 4, y: box.y + box.height / 4, width: box.width / 2, height: box.height / 2 }
}

/** 等星系里的过渡与淡入都走完（迁移是 CSS 过渡，压暗的纱有淡入）：停下来再量位置、再取像素。 */
const settled = (page: Page) =>
  page.waitForFunction(() => document.querySelector('.kc-cng')!.getAnimations({ subtree: true }).length === 0)

const center = async (locator: Locator) => {
  const box = (await locator.boundingBox())!
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

test('全市场星系：读数、换分组点飞过去、悬停压暗、图下答案聚焦与联动', async ({ page }) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.setViewportSize({ width: 1600, height: 1000 })
  await openPanel(page, {
    kind: 'cnGalaxy',
    symbol: null,
    group: 'A',
    width: 1100,
    height: 900,
    time: BEIJING_1030,
    peer: { kind: 'chart', symbol: SIM1, settings: {} },
  })
  const root = page.locator('.kc-cng')
  const readout = root.getByRole('status').first()
  await expect(readout).toContainText('全市场', { timeout: 30_000 })
  await expect(readout).toContainText(/\d+ 只/)
  // 五个交易所板块各一团（沪主板里有一只 ST）。
  await expect(root.locator('.k-galaxy-group')).toHaveCount(5)

  // 点成交额第一只：同组的图表换到它，按钮记成按下，图上画出选中标记。
  const leaders = root.getByRole('region', { name: '成交额前五' }).getByRole('button')
  await expect(leaders).toHaveCount(5)
  const first = leaders.first()
  const name = (await first.locator('.kc-cng-row-name').textContent())!
  await first.click()
  await expect(first).toHaveAttribute('aria-pressed', 'true')
  const chart = page.locator('#pane2')
  await expect(chart.getByRole('group', { name: /^\d{6} 图表$/ })).toBeVisible()
  await expect(chart.getByRole('group', { name: /SIM1/ })).toHaveCount(0)
  const mark = root.locator('.k-galaxy-mark.is-selected')
  await expect(mark).toHaveCount(1)
  await settled(page)
  const before = await center(mark)

  // 换到涨跌档：同一个点的标记挪到新位置（过渡 333ms，等它落定），没有消失。
  await root.getByRole('button', { name: '涨跌档', exact: true }).click()
  await expect(root.locator('.k-galaxy-group[data-group="沪主板"]')).toHaveCount(0)
  // 涨跌档下图下不再列「最强三团」（那是涨停 / 大涨 / 小涨，同义反复），改问涨停、跌停集中在哪个交易所板块。
  await expect(root.getByRole('region', { name: '涨停最多的板块' })).toBeVisible()
  await expect(root.getByRole('region', { name: '跌停最多的板块' })).toBeVisible()
  await expect(root.getByRole('region', { name: '最强三团' })).toHaveCount(0)
  await settled(page)
  await expect(mark).toHaveCount(1)
  const after = await center(mark)
  expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeGreaterThan(10)
  await expect(page.getByText(name).first()).toBeVisible()

  // 回到交易所板块，悬停沪主板：深主板的点变暗到原来的一半以下，沪主板自己不变暗，读数换成沪主板的。
  await root.getByRole('button', { name: '交易所板块', exact: true }).click()
  await settled(page)
  const sh = root.locator('.k-galaxy-group[data-group="沪主板"] .k-galaxy-ring')
  const sz = root.locator('.k-galaxy-group[data-group="深主板"] .k-galaxy-ring')
  await page.mouse.move(5, 5)
  const shBefore = await contrast(page, await core(sh))
  const szBefore = await contrast(page, await core(sz))
  const shBox = (await sh.boundingBox())!
  await page.mouse.move(shBox.x + shBox.width / 2, shBox.y + shBox.height / 2)
  await expect(root.locator('.kc-cng-veil')).toHaveAttribute('data-veil-group', '沪主板')
  await expect(readout).toContainText('沪主板')
  await settled(page)
  expect(await contrast(page, await core(sz))).toBeLessThan(szBefore * 0.5)
  expect(await contrast(page, await core(sh))).toBeGreaterThan(shBefore * 0.8)
  await page.mouse.move(5, 5)
  await expect(root.locator('.kc-cng-veil')).toHaveCount(0)

  // 点「最强三团」第一行：键盘焦点落到那一团、别的压暗、读数换成它。
  const strongest = root.getByRole('region', { name: '最强三团' }).getByRole('button').first()
  const group = (await strongest.locator('.kc-cng-row-name').textContent())!
  await strongest.click()
  await expect(root.locator(`.k-galaxy-group[data-group="${group}"]`)).toBeFocused()
  await expect(root.locator('.kc-cng-veil')).toHaveAttribute('data-veil-group', group)
  await expect(readout.locator('.kc-cng-scope strong')).toHaveText(group)
  await expect(strongest).toHaveAttribute('aria-pressed', 'true')
  expect(errors).toEqual([])
})

test('全市场星系：没连行情写原因，不画样本', async ({ page }) => {
  await openPanel(page, { kind: 'cnGalaxy', symbol: null, connect: false, width: 800, height: 600 })
  await expect(page.getByText('取不到全市场快照')).toBeVisible()
  await expect(page.locator('[data-slot="symbol-galaxy"]')).toHaveCount(0)
})
