// SPDX-License-Identifier: AGPL-3.0-only
import { A_SHARE_EVENING, column, expectClean, firstColumn, openTab, openTemplate, tabNames, tile } from './ashare-kit'
import { expect, journeyStep, test } from './verify-kit'

// 旅程「盘中动态」（`pnpm verify drive fupanba-session`，#2200、#2164；功能地图 fupanba-session）：从模板新建「盘中动态」，
// 指数、涨跌停统计、涨停池、涨跌家数、板块、炸板池六块明细都有数。对照表：fupanba.md 的 Z19。
test.use({ laneTime: A_SHARE_EVENING })

test('盘中动态：指数、涨跌停统计、涨停池、涨跌家数、板块、炸板池有数', async ({ page, diagnostics }) => {
  test.setTimeout(90_000)
  await openTemplate(page, '盘中动态')

  await journeyStep(page, '六格都在', async () => {
    for (const id of ['strip', 'indices', 'breadth', 'pool', 'rank', 'broken'])
      await expect(tile(page, id), `盘中动态里有格子「${id}」`).toBeVisible()
    expect(await tabNames(tile(page, 'broken')), '炸板池这一格叠着涨停池与回封').toEqual(['涨停池', '回封'])
  })

  await journeyStep(page, '指数：九只，涨跌幅带正负号', async () => {
    const indices = tile(page, 'indices')
    await expect(indices.locator('[data-row]'), '九只主要指数').toHaveCount(9, { timeout: 30_000 })
    expect((await firstColumn(indices)).slice(0, 3), '前三只是上证指数、深证成指、创业板指').toEqual([
      '上证指数',
      '深证成指',
      '创业板指',
    ])
    for (const text of await column(indices, '涨跌幅')) expect(text, '涨跌幅带正负号').toMatch(/^[+−]\d+\.\d\d%$/)
  })

  await journeyStep(page, '涨跌停统计与涨跌家数', async () => {
    const breadth = tile(page, 'breadth')
    await expect(breadth.locator('.kc-an-readout').filter({ hasText: '涨停家数' }), '有涨停家数读数').toContainText(
      '66',
    )
    await expect(breadth.locator('.kc-an-readout').filter({ hasText: '跌停家数' }), '有跌停家数读数').toContainText(
      '20',
    )
    await expect(
      breadth.locator('.kc-an-segbar-legend').first().locator('li'),
      '上涨、平盘、下跌的家数与占比',
    ).toHaveText([/^上涨\s*1950 · 41\.0%$/, /^平盘\s*160 · 3\.4%$/, /^下跌\s*2650 · 55\.7%$/])
  })

  await journeyStep(page, '涨停池、板块排行、炸板池', async () => {
    const pool = tile(page, 'pool')
    await expect(pool.getByRole('combobox', { name: '池子' }), '涨停池预选涨停').toContainText('涨停')
    expect(await firstColumn(pool), '涨停池两只').toEqual(['模拟沪主板', '模拟创业板'])
    expect(await column(pool, '连板'), '连板数').toEqual(['3', '1'])
    const rank = tile(page, 'rank')
    expect(await firstColumn(rank), '板块排行按涨幅从高到低').toEqual(['模拟行业 C', '机器人', '半导体'])
    expect(await column(rank, '涨跌幅'), '板块涨跌幅').toEqual(['+2.30%', '+1.90%', '−2.10%'])
    const broken = tile(page, 'broken')
    await expect(broken.getByRole('combobox', { name: '池子' }), '炸板池').toContainText('炸板')
    expect(await firstColumn(broken), '炸板的是模拟科创板').toEqual(['模拟科创板'])
    await openTab(broken, '回封')
    expect(await firstColumn(broken), '回封的是模拟沪主板').toEqual(['模拟沪主板'])
  })

  await expectClean(page, diagnostics.pageErrors)
})
