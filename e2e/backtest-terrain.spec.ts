// SPDX-License-Identifier: AGPL-3.0-only
import { expect, openApp, test } from './journeys/okx'
import { newFromTemplate } from './new-from-template'

// 参数地形（#3957 的前端）：一个声明的参数、一个写死的长度自动铺成一片地形（声明的带上下限，整片一百多组，
// CI 上两个线程也铺得完）；换一格，旁边那张图是那一组完整重跑的结果，
// 两处净盈亏一字不差；Esc 放回原来那组；「用这组」把源码里的数改掉，图上跟着换。

const SCRIPT = `//@version=6
strategy("地形样例", overlay = true, initial_capital = 10000, default_qty_type = strategy.percent_of_equity, default_qty_value = 50)
n = input.int(3, "f", minval = 2, maxval = 7)
f = ta.ema(close, n)
s = ta.ema(close, 8)
if ta.crossover(f, s)
    strategy.entry("多", strategy.long)
if ta.crossunder(f, s)
    strategy.entry("空", strategy.short)`

test('backtest-terrain', async ({ page, rig: _rig }) => {
  test.setTimeout(180_000)
  await openApp(page)
  await newFromTemplate(page, '量化研究')
  const report = page.getByRole('region', { name: /^图表脚本回测/ })
  const editor = page.getByRole('textbox', { name: 'Pine 脚本' })
  await editor.fill(SCRIPT)
  await page
    .getByRole('toolbar', { name: '脚本编辑器' })
    .getByRole('button', { name: /^(加到|更新)图表$/ })
    .click()
  const terrain = report.getByRole('application', { name: /^参数地形/ })
  await expect(terrain).toHaveAttribute('data-elapsed', /\d/, { timeout: 90_000 })
  const onLand = terrain.locator('[data-field="terrain-net"]')
  const onChart = report.locator('.kc-recap-head [data-field="net"]')
  const home = await onLand.innerText()
  await expect(onChart).toHaveText(home)
  await expect(terrain).toContainText('f 3 · s 8')

  await terrain.focus()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expect(terrain).toContainText('f 3 · s 10')
  const tried = await onLand.innerText()
  expect(tried).not.toBe(home)
  await expect(onChart).toHaveText(tried)
  await expect(editor.locator('.kc-tuning-next')).toHaveText(['10'])

  await page.keyboard.press('Escape')
  await expect(onLand).toHaveText(home)
  await expect(onChart).toHaveText(home)
  await expect(terrain.getByRole('button', { name: '用这组' })).toHaveCount(0)

  // 收起就不铺，右边照常；再打开还是那片。
  await report.getByRole('button', { name: '收起参数地形' }).click()
  await expect(terrain).toHaveCount(0)
  await expect(onChart).toHaveText(home)
  await report.getByRole('button', { name: '打开参数地形' }).click()
  await expect(terrain).toHaveAttribute('data-elapsed', /\d/)
  await terrain.focus()

  await page.keyboard.press('ArrowDown')
  await expect(terrain).toContainText('f 3 · s 9')
  await terrain.getByRole('button', { name: '用这组' }).click()
  await expect(editor).toContainText('s = ta.ema(close, 9)', { timeout: 30_000 })
  await expect(terrain.getByRole('button', { name: '用这组' })).toHaveCount(0, { timeout: 30_000 })
  await expect(terrain).toContainText('f 3 · s 9')
})
