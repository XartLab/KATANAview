// SPDX-License-Identifier: AGPL-3.0-only
import { addPanel, chart, chartBar, expect, openAndConnect, test } from './journeys/app'

// 公式品种（#854）：在品种搜索里打公式，选中后图上画算出来的 K 线，跟着实时行情走。整个应用连测试车道的模拟行情。

test('搜 SIM1/SIM2 出一行公式品种，回车后图上画出 K 线', async ({ page, lane: _lane }) => {
  await openAndConnect(page)
  await addPanel(page, '图表')
  const panel = chart(page)
  await panel.click()
  await page.keyboard.type('SIM1/SIM2')
  const search = page.getByRole('dialog', { name: '品种搜索' })
  await expect(search.getByRole('textbox', { name: '搜索品种' })).toHaveValue('SIM1/SIM2')
  await expect(
    search
      .getByText(/SIM1USDT.*\/SIM2USDT/)
      .filter({ visible: true })
      .first(),
  ).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(search).toHaveCount(0)
  await expect(chartBar(page).getByRole('button', { name: /^品种：.*SIM1USDT.*\/SIM2USDT/ })).toBeVisible()
  await expect(panel.getByText('数据源里没有这个品种')).toHaveCount(0)
  // 图例的收盘价是两条腿相除：模拟的 SIM1 在 60000 上下、SIM2 在 3000 上下，比值是两位数。
  await expect(panel.getByRole('group', { name: /图表$/ }).getByText(/最新一根 .*收 [\d.]+/)).toBeAttached()
  // 公式品种没有成交量：图例写「—」，不写 0。
  await expect(panel.locator('.kc-legend-kv', { hasText: '量' })).toHaveText(/—/)
  await page.screenshot({ path: test.info().outputPath('spread.png') })
})

test('多腿公式带括号和常数，算出负值也照画', async ({ page, lane: _lane }) => {
  await openAndConnect(page)
  await addPanel(page, '图表')
  const panel = chart(page)
  await panel.click()
  await page.keyboard.press('s')
  const search = page.getByRole('dialog', { name: '品种搜索' })
  await search.getByRole('textbox', { name: '搜索品种' }).fill('(SIM2 - SIM1) / 1000')
  await expect(
    search
      .getByText(/SIM2USDT.* - SIM1USDT/)
      .filter({ visible: true })
      .first(),
  ).toBeVisible()
  await search.getByRole('textbox', { name: '搜索品种' }).press('Enter')
  await expect(search).toHaveCount(0)
  await expect(chartBar(page).getByRole('button', { name: /^品种：.*SIM2USDT.* - SIM1USDT/ })).toBeVisible()
  await expect(panel.getByRole('group', { name: /图表$/ }).getByText(/最新一根 .*收 [-−]\d/)).toBeAttached()
  await page.screenshot({ path: test.info().outputPath('formula.png') })
})
