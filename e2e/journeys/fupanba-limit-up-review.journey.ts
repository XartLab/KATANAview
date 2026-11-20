// SPDX-License-Identifier: AGPL-3.0-only
import { A_SHARE_EVENING, column, expectClean, firstColumn, openTab, openTemplate, tabNames, tile } from './ashare-kit'
import { expect, journeyStep, test } from './verify-kit'

// 旅程「涨停复盘」（`pnpm verify drive fupanba-limit-up-review`，#2200、#2164；功能地图 fupanba-limit-up-review）：从模板新建「涨停复盘」，
// 连板梯队、风口题材、涨停池与回封、涨停时间流带原因。对照表：fupanba.md 的 Z47、Z43（涨停复盘这一半，盘后复盘那一半在 fupanba-after）。
test.use({ laneTime: A_SHARE_EVENING })

test('涨停复盘：连板梯队、风口题材、涨停池与回封、涨停时间流带原因', async ({ page, diagnostics }) => {
  test.setTimeout(90_000)
  await openTemplate(page, '涨停复盘')

  await journeyStep(page, '五格都在', async () => {
    for (const id of ['strip', 'ladder', 'themes', 'pool', 'feed'])
      await expect(tile(page, id), `涨停复盘里有格子「${id}」`).toBeVisible()
    expect(await tabNames(tile(page, 'pool')), '涨停池这一格叠着回封').toEqual(['涨停池', '回封'])
  })

  await journeyStep(page, '连板梯队：按板位分组，写晋级', async () => {
    const ladder = tile(page, 'ladder')
    await expect(ladder.getByText('模拟沪主板'), '梯队有数').toBeVisible({ timeout: 30_000 })
    const titles = await ladder.locator('.kc-an-group-title').allTextContents()
    expect(
      titles.map((text) => parseInt(text, 10)),
      '组名带连板数，从高到低',
    ).toEqual([3, 2, 1])
    await expect(ladder.getByText('晋级 1/1'), '三板这一组晋级 1/1').toBeVisible()
    await expect(ladder.getByText('晋级 0/2'), '二板这一组晋级 0/2').toBeVisible()
    await expect(
      ladder.locator('.kc-an-readout').filter({ hasText: '封板率' }).locator('[data-slot="metric-value"]'),
      '封板率',
    ).toHaveText('66.7%')
  })

  await journeyStep(page, '风口题材与涨停池、回封', async () => {
    const themes = tile(page, 'themes')
    expect(await column(themes, '题材'), '风口题材').toEqual(['模拟题材 A', '模拟题材 B'])
    expect((await column(themes, '涨停')).map(Number), '按涨停只数从多到少').toEqual([2, 1])
    const pool = tile(page, 'pool')
    expect(await firstColumn(pool), '涨停池两只').toEqual(['模拟沪主板', '模拟创业板'])
    await openTab(pool, '回封')
    expect(await firstColumn(pool), '回封一只').toEqual(['模拟沪主板'])
  })

  await journeyStep(page, '涨停时间流带原因', async () => {
    const rows = tile(page, 'feed').locator('.kc-an-feed li')
    await expect(rows, '两只涨停').toHaveCount(2)
    await expect(rows.first().locator('.kc-an-feed-time'), '带时间').toHaveText(/^\d\d:\d\d:\d\d$/)
    await expect(rows.first().locator('.kc-an-feed-type'), '写着几天几板').toHaveText('3/3')
    await expect(rows.first().locator('.kc-an-feed-detail'), '带涨停原因').toHaveText('模拟题材 A+模拟题材 B')
  })

  await expectClean(page, diagnostics.pageErrors)
})
